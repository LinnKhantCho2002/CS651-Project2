import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {SVGRenderer} from 'three/addons/renderers/SVGRenderer.js';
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
export function mountScene(host,onSelect) {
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
  controls.enablePan=false;controls.minZoom=.45;controls.maxZoom=4;
  controls.maxPolarAngle=Math.PI*.47;controls.minPolarAngle=.045;
  controls.zoomToCursor=false;
  let model=new THREE.Group(),objects=[],radius=4,roomKey='',selection;
  scene.add(model);
  function render(){renderer.render(scene,camera);}
  function size(){
    const w=host.clientWidth,h=host.clientHeight;
    if(!w||!h)return;
    const aspect=w/h,half=radius*(aspect>1.35 ? .82 : 1.01);
    camera.top=half/Math.min(1,aspect);camera.bottom=-camera.top;
    camera.right=camera.top*aspect;camera.left=-camera.right;
    camera.updateProjectionMatrix();renderer.setSize(w,h);render();
  }
  function home(){
    const center=controls.target;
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
  function update({room,items,door,windows=[]}){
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
    objects=items.map(furnitureModel);model.add(...objects);
    const bounds=new THREE.Box3().setFromObject(model);
    const span=bounds.getSize(new THREE.Vector3());
    radius=Math.max(.3,span.length()/2);
    const center=bounds.getCenter(new THREE.Vector3()),key=w+'x'+d;
    sun.target.position.copy(center);sun.position.copy(center).addScaledVector(new THREE.Vector3(-1,2,1.25),radius*2);
    Object.assign(sun.shadow.camera,{left:-radius,right:radius,top:radius,bottom:-radius,far:radius*10});
    sun.shadow.camera.updateProjectionMatrix();
    camera.position.add(center.clone().sub(controls.target));controls.target.copy(center);
    if(key!==roomKey){roomKey=key;home();}
    controls.update();size();select(selection);
  }
  const raycaster=new THREE.Raycaster();let press;
  function down(e){press=[e.clientX,e.clientY];}
  function up(e){
    if(!press||Math.hypot(e.clientX-press[0],e.clientY-press[1])>4)return;
    const rect=surface.getBoundingClientRect();if(!rect.width||!rect.height)return;
    raycaster.setFromCamera(new THREE.Vector2((e.clientX-rect.left)/rect.width*2-1,1-(e.clientY-rect.top)/rect.height*2),camera);
    let hit=raycaster.intersectObjects(objects,true)[0]?.object;
    while(hit&&!hit.userData.itemId)hit=hit.parent;
    if(hit)onSelect(hit.userData.itemId);
  }
  surface.addEventListener('pointerdown',down);surface.addEventListener('pointerup',up);
  controls.addEventListener('change',render);
  const observer=new ResizeObserver(size);observer.observe(host);
  return {update,select,home,turn,zoom,dispose(){
    observer.disconnect();controls.removeEventListener('change',render);controls.dispose();
    surface.removeEventListener('pointerdown',down);surface.removeEventListener('pointerup',up);
    disposeTree(model);sun.shadow.dispose();renderer.dispose?.();renderer.forceContextLoss?.();surface.remove();
  }};
}
