import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {SVGRenderer} from 'three/addons/renderers/SVGRenderer.js';
import {furnitureFacing} from '../../shared/furniture-facing.js';
import {clampItem} from '../../shared/layout-geometry.js';
import {furnitureModel} from './furniture-model.js';

function disposeTree(root) {
  const materials=new Set();
  root.traverse(obj=>{obj.geometry?.dispose();if(obj.material) materials.add(obj.material);});
  for(const mat of materials) mat.dispose();
}
function cuboid(w,h,d,color,x,y,z) {
  const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),new THREE.MeshLambertMaterial({color}));
  mesh.position.set(x,y,z);return mesh;
}
// All wall lengths and opening offsets use plan coordinates. The upper part of
// the two camera-side walls is cut away so it cannot conceal the furniture.
function roomWalls(room,door,windows,model) {
  const panels=[];
  for (const side of ['top','right','bottom','left']) {
    const horizontal=side==='top'||side==='bottom';
    const length=horizontal?room.width:room.depth;
    const edge={top:0,right:room.width,bottom:room.depth,left:0}[side];
    const outside=(side==='top'||side==='left')?-.035:.035;
    const upper=new THREE.Group();
    model.add(upper);
    panels.push({side,upper});
    function section(parent,start,end,low,high,color,thickness=.07) {
      if (end<=start || high<=low) return;
      const mid=(start+end)/2;
      parent.add(cuboid(horizontal?end-start:thickness,high-low,horizontal?thickness:end-start,
        color,horizontal?mid:edge+outside,(low+high)/2,horizontal?edge+outside:mid));
    }
    const spans=(windows||[]).filter(win=>win.wall===side).map(win=>[win.offset,win.offset+win.length]);
    const touches=door && Math.abs(({top:door.y,right:door.x+door.width,bottom:door.y+door.depth,left:door.x})[side]-edge)<.01;
    const clearance=touches?(horizontal?[door.x,door.x+door.width]:[door.y,door.y+door.depth]):null;
    const cuts=[...new Set([0,length,...spans.flat(),...(clearance||[])].map(n=>Math.max(0,Math.min(length,n))))].sort((a,b)=>a-b);
    for(let i=1;i<cuts.length;i++) {
      const start=cuts[i-1],end=cuts[i],mid=(start+end)/2;
      if(clearance && mid>clearance[0] && mid<clearance[1]) continue;
      const hasWindow=spans.some(([a,b])=>mid>a && mid<b);
      section(model,start,end,0,.09,hasWindow?'#478c99':'#cbbfae');
      section(upper,start,end,.09,hasWindow ? .66 : 1.48,'#e8e1d5');
      if(hasWindow) {
        section(upper,start,end,.66,.70,'#ae9d87',.13);
        section(upper,start,end,.70,1.36,'#b9dbe1',.025);
        for (const post of [start,mid,end-.035]) section(upper,post,Math.min(end,post+.035),.70,1.36,'#f2eee4');
        section(upper,start,end,1.36,1.48,'#e8e1d5');
      }
    }
  }
  return panels;
}
export function mountScene(host,{onSelect,canMove,onMove}) {
  let renderer;
  try {
    renderer=new THREE.WebGLRenderer({antialias:true,alpha:false});
    renderer.shadowMap.enabled=true;
    renderer.shadowMap.type=THREE.PCFSoftShadowMap;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2));
  } catch {
    renderer=new SVGRenderer();
    renderer.setQuality('high');
  }
  const surface=renderer.domElement;
  surface.setAttribute('aria-label','Interactive 3D room model');
  surface.setAttribute('role','img');
  host.append(surface);
  const scene=new THREE.Scene();scene.background=new THREE.Color('#f4f2eb');
  scene.add(new THREE.HemisphereLight(0xfff9ec,0xc9d6c8,1.7));
  const sun=new THREE.DirectionalLight(0xfff7e5,1.75);
  sun.castShadow=true;sun.shadow.mapSize.set(1024,1024);sun.shadow.bias=-.0005;scene.add(sun,sun.target);
  const camera=new THREE.OrthographicCamera(-5,5,5,-5,.01,500);
  const controls=new OrbitControls(camera,surface);
  controls.minZoom=.45;controls.maxZoom=4;
  controls.maxPolarAngle=Math.PI*.47;controls.minPolarAngle=.045;
  controls.zoomToCursor=false;
  const roomCenter=new THREE.Vector3();
  let model=new THREE.Group(),objects=[],radius=4,roomKey='',selection;
  scene.add(model);
  let walls=[];
  function render(){
    const dx=camera.position.x-controls.target.x,dz=camera.position.z-controls.target.z;
    for(const {side,upper} of walls) upper.visible=({left:dx,right:-dx,top:dz,bottom:-dz})[side]>.001;
    renderer.render(scene,camera);
  }
  function size(){
    const w=host.clientWidth,h=host.clientHeight;
    if(!w||!h)return;
    const aspect=w/h,half=radius*(aspect>1.35 ? .82 : 1.01);
    camera.top=half/Math.min(1,aspect);camera.bottom=-camera.top;
    camera.right=camera.top*aspect;camera.left=-camera.right;
    camera.updateProjectionMatrix();renderer.setSize(w,h);render();
  }
  function home(){
    const center=roomCenter;
    controls.target.copy(center);
    camera.position.copy(center).add(new THREE.Vector3(-.85,.99,1.22).multiplyScalar(radius*2));
    camera.zoom=1;camera.updateProjectionMatrix();controls.update();render();
  }
  function turn(angle){
    const offset=camera.position.clone().sub(controls.target);
    offset.applyAxisAngle(new THREE.Vector3(0,1,0),angle);
    camera.position.copy(controls.target).add(offset);controls.update();
  }
  function zoom(factor){
    camera.zoom=THREE.MathUtils.clamp(camera.zoom*factor,controls.minZoom,controls.maxZoom);
    camera.updateProjectionMatrix();render();
  }
  function select(id) {
    selection=id;
    for(const obj of objects) obj.traverse(node=>{
      if(node.material?.emissive) node.material.emissive.setHex(obj.userData.itemId===id?0x192c19:0);
    });
    render();
  }
  let roomSize, furniture;
  function update({room,items,door,windows=[]}){
    cancelGesture();
    roomSize=room;
    furniture=new Map(items.map(item=>[item.id,item]));
    scene.remove(model);disposeTree(model);model=new THREE.Group();scene.add(model);
    const w=room.width,d=room.depth;
    model.add(cuboid(w+.08,.09,d+.08,'#cebea3',w/2,-.057,d/2));
    const floor=cuboid(w,.025,d,'#ede5d4',w/2,-.011,d/2);floor.receiveShadow=true;model.add(floor);
    for(let x=.5;x<w;x+=.5)model.add(cuboid(.009,.003,d,'#dfd3ba',x,.003,d/2));
    for(let z=.5;z<d;z+=.5)model.add(cuboid(w,.003,.009,'#dfd3ba',w/2,.003,z));
    if(door)model.add(cuboid(door.width,.012,door.depth,'#e1b086',door.x+door.width/2,.009,door.y+door.depth/2));
    for(const win of windows || []) {
      const horizontal=win.wall==='top'||win.wall==='bottom';
      const x=horizontal?win.offset+win.length/2:win.wall==='right'?w:0;
      const z=horizontal?(win.wall==='bottom'?d:0):win.offset+win.length/2;
      model.add(cuboid(horizontal?win.length:.06,.075,horizontal?.06:win.length,'#27879c',x,.035,z));
    }
    walls=roomWalls(room,door,windows,model);
    objects=items.map(item=>furnitureModel(item,furnitureFacing(item,items,room)?.direction));model.add(...objects);
    const bounds=new THREE.Box3().setFromObject(model);
    const span=bounds.getSize(new THREE.Vector3());
    radius=Math.max(.3,span.length()/2);
    const center=bounds.getCenter(new THREE.Vector3()),key=w+'x'+d;
    sun.target.position.copy(center);sun.position.copy(center).addScaledVector(new THREE.Vector3(-1,2,1.25),radius*2);
    Object.assign(sun.shadow.camera,{left:-radius,right:radius,top:radius,bottom:-radius,far:radius*10});
    sun.shadow.camera.updateProjectionMatrix();
    const shift=center.clone().sub(roomCenter);
    camera.position.add(shift);controls.target.add(shift);roomCenter.copy(center);
    if(key!==roomKey){roomKey=key;home();}
    controls.update();size();select(selection);
  }
  const raycaster=new THREE.Raycaster();
  const floor=new THREE.Plane(new THREE.Vector3(0,1,0),0);
  const floorPoint=new THREE.Vector3();
  let gesture=null;
  function pointRay(event) {
    const rect=surface.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    raycaster.setFromCamera(new THREE.Vector2(
      (event.clientX-rect.left)/rect.width*2-1,
      1-(event.clientY-rect.top)/rect.height*2
    ),camera);
    return true;
  }
  function pickedObject(event) {
    if (!pointRay(event)) return null;
    let object=raycaster.intersectObjects(objects,true)[0]?.object;
    while (object && !object.userData.itemId) object=object.parent;
    return object;
  }
  function finishGesture(restore) {
    if (!gesture) return;
    if (restore && gesture.position) {
      gesture.object.position.copy(gesture.origin);
      render();
    }
    gesture=null;
    controls.enableRotate=true;
    controls.enableZoom=true;
    surface.style.cursor='grab';
  }
  function cancelGesture() {finishGesture(true);}
  function down(event) {
    if (!event.isPrimary) {cancelGesture();return;}
    if (event.button!==0 || event.shiftKey || event.ctrlKey || event.metaKey) return;
    const object=pickedObject(event);
    if (!object) return;
    const id=object.userData.itemId;
    gesture={pointer:event.pointerId,id,object,startX:event.clientX,startY:event.clientY};
    if (canMove(id) && raycaster.ray.intersectPlane(floor,floorPoint)) {
      // OrbitControls still tracks the pointer so a second finger can take over for pinch zoom.
      controls.enableRotate=false;
      controls.enableZoom=false;
      gesture.floorStart=floorPoint.clone();
      gesture.origin=object.position.clone();
      gesture.item=furniture.get(id);
      surface.style.cursor='grabbing';
      onSelect(id);
    }
  }
  function move(event) {
    if (!gesture) {
      if (event.pointerType==='mouse' && !event.buttons) {
        const object=pickedObject(event);
        surface.style.cursor=object && canMove(object.userData.itemId)?'move':'grab';
      }
      return;
    }
    if (gesture.pointer!==event.pointerId) return;
    const g=gesture;
    if (!g.moved && Math.hypot(event.clientX-g.startX,event.clientY-g.startY)<4) return;
    g.moved=true;
    if (!g.origin || !pointRay(event) || !raycaster.ray.intersectPlane(floor,floorPoint)) return;
    const {x,y}=clampItem({...g.item,
      x:g.item.x+floorPoint.x-g.floorStart.x,
      y:g.item.y+floorPoint.z-g.floorStart.z
    },roomSize);
    g.position={x,y};
    g.object.position.set(g.origin.x+x-g.item.x,g.origin.y,g.origin.z+y-g.item.y);
    render();
  }
  function up(event) {
    if (gesture?.pointer!==event.pointerId) return;
    move(event);
    const {id,item,position,moved,origin}=gesture;
    const changed=position && canMove(id) && (item.x!==position.x || item.y!==position.y);
    finishGesture(!changed);
    if (changed) onMove(id,position);
    else if (!moved && !origin) onSelect(id);
  }
  function interrupted(event) {
    if (event.pointerId===gesture?.pointer) cancelGesture();
  }
  surface.style.cursor='grab';
  surface.addEventListener('pointerdown',down,true);
  surface.addEventListener('pointermove',move);
  surface.addEventListener('pointerup',up);
  surface.addEventListener('pointercancel',interrupted);
  surface.addEventListener('lostpointercapture',interrupted);
  window.addEventListener('blur',cancelGesture);
  controls.addEventListener('change',render);
  const observer=new ResizeObserver(size);observer.observe(host);
  return {update,select,home,turn,zoom,dispose(){
    observer.disconnect();controls.removeEventListener('change',render);controls.dispose();
    surface.removeEventListener('pointerdown',down,true);
    surface.removeEventListener('pointermove',move);
    surface.removeEventListener('pointerup',up);
    surface.removeEventListener('pointercancel',interrupted);
    surface.removeEventListener('lostpointercapture',interrupted);
    window.removeEventListener('blur',cancelGesture);
    disposeTree(model);sun.shadow.dispose();renderer.dispose?.();renderer.forceContextLoss?.();surface.remove();
  }};
}
