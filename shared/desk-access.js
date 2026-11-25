// All coordinates are meters in the saved floor-plan frame. These planning
// assumptions describe a particular test, not a building or accessibility code.
import clipping from 'polygon-clipping';
import {appearance} from './furniture-appearance.js';
import {bearingOf,furnitureFacing} from './furniture-facing.js';
import {footprint,footprintVertices,validDoor} from './layout-geometry.js';

export const walkingWidth=.60, pullDistance=.45;
export function perimeter(item) {
  if(item.shape==='round') {
    const r=item.width/2;
    return Array.from({length:48},(_,i)=>[item.x+r+r*Math.cos(i*Math.PI/24),item.y+r+r*Math.sin(i*Math.PI/24)]);
  }
  return footprintVertices(item).map(([x,y])=>[item.x+x,item.y+y]);
}
function center(item) {
  const box=footprint(item);
  return [item.x+box.width/2,item.y+box.depth/2];
}
function nearest(point,pieces) {
  const [x,y]=point;
  return pieces.reduce((best,piece)=>{
    const [cx,cy]=center(piece),distance=Math.hypot(cx-x,cy-y);
    return !best || distance<best.distance ? {piece,distance} : best;
  },null)?.piece;
}
function obstacle(item) {
  const points=perimeter(item),box=footprint(item);
  return {item,points,left:item.x,right:item.x+box.width,top:item.y,bottom:item.y+box.depth};
}
function edgeDistance(x,y,a,b) {
  const dx=b[0]-a[0], dy=b[1]-a[1];
  const t=Math.max(0,Math.min(1,((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy || 1)));
  return Math.hypot(x-a[0]-t*dx,y-a[1]-t*dy);
}
function clearance(x,y,ob) {
  const {item,points}=ob;
  if(item.shape==='round') return Math.hypot(x-item.x-item.width/2,y-item.y-item.depth/2)-item.width/2;
  let inside=false,min=Infinity;
  for(let i=0,j=points.length-1;i<points.length;j=i++) {
    const a=points[j],b=points[i];
    if((a[1]>y)!==(b[1]>y) && x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0]) inside=!inside;
    min=Math.min(min,edgeDistance(x,y,a,b));
  }
  return inside ? -min : min;
}
// The door rectangle denotes an entrance zone. Its contact with a perimeter
// wall locates the opening. At a corner either contact may be the real door.
function entries(door,room,r) {
  const openings=[];
  function add(wall,x,y,span){if(span+1e-8>=2*r)openings.push({wall,x,y});}
  if(door.x<=.01)add('left',r,door.y+door.depth/2,door.depth);
  if(door.y<=.01)add('top',door.x+door.width/2,r,door.width);
  if(door.x+door.width>=room.width-.01)add('right',room.width-r,door.y+door.depth/2,door.depth);
  if(door.y+door.depth>=room.depth-.01)add('bottom',door.x+door.width/2,room.depth-r,door.width);
  return openings;
}
// Distance to a footprint edge along the seat's forward axis. This also
// catches a cabinet between the chair and desk when both have empty floor behind them.
function forwardEdge(origin,front,item) {
  const points=perimeter(item);
  let nearest=Infinity;
  for(let i=0;i<points.length;i++) {
    const a=points[i],b=points[(i+1)%points.length];
    const dx=b[0]-a[0],dy=b[1]-a[1],det=front[0]*dy-front[1]*dx;
    if(Math.abs(det)<1e-8)continue;
    const ax=a[0]-origin[0],ay=a[1]-origin[1];
    const distance=(ax*dy-ay*dx)/det,along=(ax*front[1]-ay*front[0])/det;
    if(distance>=0 && along>=0 && along<=1)nearest=Math.min(nearest,distance);
  }
  return nearest;
}
function walkingRoute(items,room,door,goal,front) {
  const radius=walkingWidth/2;
  const solid=items.filter(i=>appearance(i).style!=='rug').map(obstacle);
  const target=solid.find(o=>o.item.id===goal.id);
  const step=Math.max(.08,Math.max(room.width,room.depth)/130);
  const nx=Math.ceil(room.width/step),ny=Math.ceil(room.depth/step);
  const dx=room.width/nx,dy=room.depth/ny;
  const previous=new Int32Array(nx*ny).fill(-2), queue=new Int32Array(nx*ny);
  let head=0,tail=0;
  function fits(x,y,padding=0) {
    if(x<radius-1e-8||y<radius-1e-8||x>room.width-radius+1e-8||y>room.depth-radius+1e-8)return false;
    const r=radius+padding;
    return solid.every(o=>x<o.left-r || x>o.right+r || y<o.top-r || y>o.bottom+r || clearance(x,y,o)>=r-1e-8);
  }
  // Seed only cells connected to a real wall opening. Never jump a blocker.
  for(const e of entries(door,room,radius)) {
    const horizontal=e.wall==='top'||e.wall==='bottom';
    for(let i=0;i<(horizontal?nx:ny);i++) {
      const along=(i+.5)*(horizontal?dx:dy);
      const start=horizontal?door.x:door.y,span=horizontal?door.width:door.depth;
      const entryAlong=Math.max(start+radius,Math.min(start+span-radius,along));
      if(Math.abs(entryAlong-along)>(horizontal?dx:dy)/2+.0001)continue;
      const col=horizontal?i:Math.round((e.x+(e.wall==='left'?dx/2:-dx/2))/dx-.5);
      const row=!horizontal?i:Math.round((e.y+(e.wall==='top'?dy/2:-dy/2))/dy-.5);
      const x=(col+.5)*dx,y=(row+.5)*dy,idx=row*nx+col;
      if(idx<0||idx>=previous.length||previous[idx]!==-2||!fits(x,y,step/2)||!fits(horizontal?entryAlong:e.x,horizontal?e.y:entryAlong,step*.75))continue;
      previous[idx]=-1;queue[tail++]=idx;
    }
  }
  const [cx,cy]=center(goal);
  while(head<tail) {
    const idx=queue[head++],col=idx%nx,row=Math.floor(idx/nx),x=(col+.5)*dx,y=(row+.5)*dy;
    // Reach the side/front of the chair, not a space behind its backrest.
    if(x>=target.left-radius-.18 && x<=target.right+radius+.18 && y>=target.top-radius-.18 && y<=target.bottom+radius+.18 &&
        clearance(x,y,target)<=radius+.18 && (!front || (x-cx)*front[0]+(y-cy)*front[1]>=-.12)) {
      const path=[];
      for(let k=idx;k>=0;k=previous[k])path.push([(k%nx+.5)*dx,(Math.floor(k/nx)+.5)*dy]);
      return path.reverse().filter((p,i,all)=>i===0||i===all.length-1 ||
        ((p[0]===all[i-1][0])!==(p[0]===all[i+1][0])));
    }
    for(const [a,b] of [[col-1,row],[col+1,row],[col,row-1],[col,row+1]]) {
      if(a<0||a>=nx||b<0||b>=ny)continue;
      const n=b*nx+a;if(previous[n]!==-2)continue;
      previous[n]=-3;
      // Half a grid step of extra obstacle clearance certifies the edge
      // between adjacent centers as well as the individual endpoints.
      if(!fits((a+.5)*dx,(b+.5)*dy,Math.max(dx,dy)/2))continue;
      previous[n]=idx;queue[tail++]=n;
    }
  }
  return [];
}
function pullCheck(chair,items,room,door,front) {
  const dx=-front[0]*pullDistance,dy=-front[1]*pullDistance;
  const pulled={...chair,x:chair.x+dx,y:chair.y+dy},box=footprint(chair);
  if([chair,pulled].some(i=>i.x<-.001||i.y<-.001||i.x+box.width>room.width+.001||i.y+box.depth>room.depth+.001))
    return {pulled,blocker:'a wall'};
  const start=perimeter(chair),end=perimeter(pulled);
  // Sweep each edge along the displacement. This preserves concave cutouts.
  const swept=[start,end,...start.map((p,i)=>[p,start[(i+1)%start.length],end[(i+1)%end.length],end[i]])];
  for(const other of [...items,door]) {
    if(other===chair||appearance(other).style==='rug')continue;
    const shape=perimeter(other);
    if(swept.some(ring=>clipping.intersection([ring],[shape]).length))return {pulled,blocker:other.name||'the entrance'};
  }
  return {pulled};
}

export function checkDesk(items,room,door,deskId) {
  const desk=items.find(i=>i.id===deskId),desks=items.filter(i=>appearance(i).style==='desk');
  if(!desk||!validDoor(door,room)||door.confirmed===false) return {status:'unknown',reason:'A confirmed entrance is needed.'};
  const walls=[door.x,door.y,room.width-door.x-door.width,room.depth-door.y-door.depth];
  if(Math.min(...walls)>.01)return {status:'unknown',reason:'Place the entrance against its wall to check the route.'};
  const chairs=items.filter(i=>appearance(i).style==='chair' && nearest(center(i),desks)?.id===desk.id);
  const chair=nearest(center(desk),chairs);
  if(!chair) {
    const path=walkingRoute(items,room,door,desk,null);
    return {desk,route:!!path.length,path,status:'no-chair',reason:'Chair pull-out needs a desk chair in the plan.'};
  }
  const side=furnitureFacing(chair,items,room),r=bearingOf(side.direction)*Math.PI/180;
  const front=[Math.sin(r),-Math.cos(r)],origin=center(chair);
  const deskEdge=forwardEdge(origin,front,desk),seatEdge=forwardEdge(origin,front,chair);
  const workSide=Number.isFinite(deskEdge) && Number.isFinite(seatEdge) && deskEdge-seatEdge<.65 &&
    items.every(item=>item===chair||item===desk||appearance(item).style==='rug'||forwardEdge(origin,front,item)>=deskEdge);
  const path=walkingRoute(items,room,door,chair,front);
  const {pulled,blocker}=pullCheck(chair,items,room,door,front);
  const after=!blocker && path.length ? walkingRoute(items.map(i=>i===chair?pulled:i),room,door,pulled,front):[];
  const route=!!path.length,pull=!blocker;
  const usable=workSide && route && pull && !!after.length;
  const reason=!workSide?'Position the chair at the working side of the desk.':!route?'No continuous route to the chair was found.':blocker?`The chair would hit ${blocker} when pulled back.`:!after.length?'Pulling the chair out closes the approach.':'The entrance connects to the chair in both positions.';
  return {desk,chair,pulled,blocker,route,pull,usable,workSide,path:after.length?after:path,status:usable?'clear':'blocked',reason};
}

// Sensitivity probes are alternate sizes, never substituted into saved geometry.
export function inspectDesk(items,room,door,inventory=[],deskId) {
  const base=checkDesk(items,room,door,deskId);
  if(!base.chair)return base;
  const byId=new Map(inventory.map(i=>[i.id,i]));
  // Test the chair first, then the nearest estimated pieces. Ask about one
  // dimension only if the resulting access decision actually differs.
  const [cx,cy]=center(base.chair);
  const candidates=[base.chair,...items.filter(i=>i!==base.chair && appearance(i).style!=='rug').sort((a,b)=>
    Math.hypot(a.x-cx,a.y-cy)-Math.hypot(b.x-cx,b.y-cy))];
  for(const item of candidates.slice(0,8)) {
    const entry=byId.get(item.id);
    if(!entry||entry.dimensions?.confirmed||item.shape==='round')continue;
    for(const axis of ['depth','width']) {
      if(entry.measuredAxes?.[axis]!=null)continue;
      const low=item===base.chair && item[axis]>1.4 ? Math.min(.65,item[axis]*.8):item[axis]*.8;
      for(const value of [low,item[axis]*1.2]) {
        const alternative={...item,[axis]:value};
        const check=checkDesk(items.map(i=>i===item?alternative:i),room,door,deskId);
        if(check.usable!==base.usable)return {...base,question:{id:item.id,name:item.name,axis,estimate:item[axis],trial:value}};
      }
    }
  }
  return base;
}
