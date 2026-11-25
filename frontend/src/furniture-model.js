import * as THREE from 'three';
import clipping from 'polygon-clipping';
import {bearingOf} from '../../shared/furniture-facing.js';
import {appearance} from '../../shared/furniture-appearance.js';
import {footprintVertices,rotationFrame,normalizeAngle} from '../../shared/layout-geometry.js';

// Turn the details inside the saved perimeter. Rotating the mesh as a whole
// would move asymmetric outlines away from the corresponding 2D footprint.
export function furnitureModel(item, facing) {
  const group = new THREE.Group();
  const {width:w, depth:d} = item, {style,height:h} = appearance(item);
  const polygon = item.shape === 'round'
    ? Array.from({length:48}, (_,i) => [w/2*(1+Math.cos(i*Math.PI/24)),d/2*(1+Math.sin(i*Math.PI/24))])
    : footprintVertices({...item, angle:0});
  const turns = facing != null ? Math.round(normalizeAngle(bearingOf(facing)-item.angle-180)/90)%4 : 0;
  function oriented(x,z) {
    if (turns===1) return [(1-z)*w,x*d];
    if (turns===2) return [(1-x)*w,(1-z)*d];
    if (turns===3) return [z*w,(1-x)*d];
    return [x*w,z*d];
  }
  const material = color => new THREE.MeshLambertMaterial({color});
  const body=material(item.color), trim=material(new THREE.Color(item.color).multiplyScalar(.73));
  const wood=material('#846747'), light=material(new THREE.Color(item.color).lerp(new THREE.Color('#ffffff'),.16));
  function prism(ring, bottom, top, paint, radius=0) {
    if (top <= bottom || ring.length < 3) return;
    const points=ring.map(([x,z])=>new THREE.Vector2(x,-z));
    if(points[0].equals(points.at(-1)))points.pop();
    const clockwise=THREE.ShapeUtils.isClockWise(points);
    const path=new THREE.Shape();
    for(let i=0;i<points.length;i++) {
      const here=points[i],prev=points[(i+points.length-1)%points.length],next=points[(i+1)%points.length];
      // Round only convex corners, so a cushion never bridges a traced recess.
      const turn=here.clone().sub(prev).cross(next.clone().sub(here));
      const convex=clockwise ? turn<0 : turn>0;
      const offset=convex ? Math.min(radius,here.distanceTo(prev)/3,here.distanceTo(next)/3) : 0;
      const toward=neighbor=>here.clone().add(neighbor.clone().sub(here).setLength(offset));
      const start=toward(prev),end=toward(next);
      if(i===0)path.moveTo(start.x,start.y);else path.lineTo(start.x,start.y);
      if(offset)path.quadraticCurveTo(here.x,here.y,end.x,end.y);
    }
    path.closePath();
    const geom = new THREE.ExtrudeGeometry(path,{depth:top-bottom,bevelEnabled:false,curveSegments:4});
    geom.rotateX(-Math.PI/2);
    const mesh = new THREE.Mesh(geom,paint);
    mesh.position.y=bottom;mesh.castShadow=true;mesh.receiveShadow=true;group.add(mesh);
  }
  function portion(x0,z0,x1,z1,bottom,top,paint,radius=0) {
    const clip=[[oriented(x0,z0),oriented(x1,z0),oriented(x1,z1),oriented(x0,z1)]];
    for (const [outer] of clipping.intersection([polygon],clip)) prism(outer,bottom,top,paint,radius);
  }
  function slab(bottom,top,paint=body) {prism(polygon,bottom*h,top*h,paint);}
  // Clip the supports to the actual perimeter, including leaf-shaped and concave tops.
  function legs(bottom,top) {
    const size=Math.max(.04,Math.min(.13,.065/Math.min(w,d)));
    for (const [x,z] of [[.17,.17],[.83,.17],[.17,.83],[.83,.83]]) {
      let best=null;
      for(let i=0;i<polygon.length;i++) {
        const a=polygon[i], b=polygon[(i+1)%polygon.length];
        const vx=(b[0]-a[0])/w, vz=(b[1]-a[1])/d;
        const ax=a[0]/w, az=a[1]/d;
        const t=Math.max(0,Math.min(1,((x-ax)*vx+(z-az)*vz)/(vx*vx+vz*vz||1)));
        const px=ax+t*vx,pz=az+t*vz,dist=Math.hypot(px-x,pz-z);
        if(!best || dist<best.dist) best={px,pz,dist};
      }
      const support=(cx,cz)=>clipping.intersection([polygon],[[[(cx-size/2)*w,(cz-size/2)*d],[(cx+size/2)*w,(cz-size/2)*d],[(cx+size/2)*w,(cz+size/2)*d],[(cx-size/2)*w,(cz+size/2)*d]]]);
      let patches=support(x,z);
      if(!patches.length) patches=support(best.px,best.pz);
      for(const [ring] of patches) prism(ring,h*bottom,h*top,wood);
    }
  }
  if(style==='table' || style==='desk') {
    legs(0,.91); slab(.91,1);
  } else if(['sofa','armchair','chair'].includes(style)) {
    const upholstered=style!=='chair';
    const seatBase=upholstered ? .40 : .48, seatTop=upholstered ? .57 : .55;
    legs(0,upholstered ? .14 : seatBase);
    slab(upholstered ? .14 : seatBase,upholstered ? seatBase : seatTop,trim);
    const seats=style==='sofa'?Math.max(2,Math.min(4,Math.round((turns%2?d:w)/.82))):1;
    for(let i=0;i<seats;i++) {
      portion(i/seats+.007,.08,(i+1)/seats-.007,1,h*seatBase,h*seatTop,light,.045);
      if(upholstered)portion(i/seats+.012,.04,(i+1)/seats-.012,.23,h*seatTop,h*.97,body,.035);
    }
    portion(0,0,1,upholstered ? .14 : .085,h*.43,h,body,.025);
    if(upholstered) for(const [a,b] of [[0,.085],[.915,1]]) portion(a,.08,b,1,h*.43,h*.76,body,.03);
  } else if(style==='shelf'||style==='cabinet') {
    slab(0,.055,trim); slab(.955,1);
    portion(0,0,1,.07,0,h,trim);
    portion(0,0,.055,1,0,h,body); portion(.945,0,1,1,0,h,body);
    if(style==='shelf') {slab(.33,.365);slab(.65,.685);}
    else {portion(.01,.9,.49,1,h*.065,h*.95,body);portion(.51,.9,.99,1,h*.065,h*.95,light);}
  } else if(style==='screen') {
    slab(0,.045,trim);
    portion(.44,.38,.56,.62,h*.04,h*.23,trim);
    portion(0,.35,1,.60,h*.19,h,trim);
    portion(.025,.60,.975,.63,h*.22,h*.97,material('#273338'));
  } else if(style==='bed') {
    slab(.04,.30,trim);slab(.30,.66,light);portion(0,0,1,.08,0,h,body);
    portion(.10,.11,.90,.29,h*.66,h*.76,light);
  } else if(style==='lamp') {
    slab(0,.045,wood);portion(.45,.45,.55,.55,h*.045,h*.80,wood);slab(.76,1,light);
  } else if(style==='stool') {legs(0,.65);slab(.65,1);}
  else slab(0,1);
  const {ox,oy}=rotationFrame(item);
  group.position.set(item.x+ox,0,item.y+oy);
  group.rotation.y=-item.angle*Math.PI/180;
  group.userData.itemId=item.id;
  return group;
}
