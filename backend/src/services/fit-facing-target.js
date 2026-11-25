import {bearingOf,furnitureFacing,seatApproach,targetBearing} from '../../../shared/furniture-facing.js';
import {appearance} from '../../../shared/furniture-appearance.js';
import {checkRoomLayout,footprint,footprintsOverlap,normalizeAngle,round} from '../../../shared/layout-geometry.js';

const commonShifts=[[0,0],...[.25,.55].flatMap(radius=>Array.from({length:8},(_,i)=>
  [radius*Math.cos(i*Math.PI/4),radius*Math.sin(i*Math.PI/4)]))];
const angularError=(a,b)=>normalizeAngle(a-b+180)-180;
function center(item) {
  const box=footprint(item);
  return [item.x+box.width/2,item.y+box.depth/2];
}
function centered(item,x,y) {
  const box=footprint(item);
  return {...item,x:round(x-box.width/2),y:round(y-box.depth/2)};
}
function blockedFronts(items,room) {
  const problems=new Set();
  for(const item of items) {
    const space=seatApproach(item,items,room)?.space;
    if(!space) continue;
    if(checkRoomLayout([space],room).length) problems.add(item.id+'/wall');
    for(const other of items) {
      if(other.id!==item.id && appearance(other).style!=='rug' && footprintsOverlap(space,other))
        problems.add(item.id+'/'+other.id);
    }
  }
  return problems;
}

// First try turning in place. In a furnished room the swing can hit a wall
// or another piece. Also try sharing the necessary displacement between the
// seat and its target. Locked pieces keep their footprint and position.
export function fitFacingTarget(items,index,room,door,fixedIds,refit) {
  const item=items[index],targetIndex=items.findIndex(other=>other.id===item.faceTargetId);
  if(targetIndex<0 || item.facing!=null || fixedIds.has(item.id)) return items;
  const current=furnitureFacing(item,items,room);
  if(!current) return items;
  const target=items[targetIndex],bearing=bearingOf(current.direction);
  const correction=angularError(targetBearing(item,target),bearing);
  if(Math.abs(correction)<=1) return items;
  const [x,y]=center(item),[tx,ty]=center(target);
  const distance=Math.hypot(tx-x,ty-y);
  const before=blockedFronts(items,room);
  const options=[];
  const seen=new Set();
  const shares=fixedIds.has(target.id) ? [1] : [1,0,.5,.25,.75];
  for(const fraction of [1,.875,.75,.625,.5,.375,.25,.125,0]) {
    const turn=Math.round(correction*fraction);
    const radians=(bearing+turn)*Math.PI/180;
    const oriented={...item,angle:normalizeAngle(item.angle+turn)};
    for(const delta of [0,.15,-.15,.3,-.3,.5,-.5]) {
      const separation=distance+delta;
      if(separation<=0) continue;
      const dx=tx-x-Math.sin(radians)*separation,dy=ty-y+Math.cos(radians)*separation;
      for(const share of shares) {
        // For a fixed target the seat absorbs the entire displacement.
        const shifts=share===1 && fixedIds.has(target.id) ? [[0,0]] : commonShifts;
        for(const [sx,sy] of shifts) {
          const moved=centered(oriented,x+share*dx+sx,y+share*dy+sy);
          const focal=share===1 && !sx && !sy ? target : centered(target,tx-(1-share)*dx+sx,ty-(1-share)*dy+sy);
          if(Math.min(moved.x,moved.y,focal.x,focal.y)<0) continue;
          const key=[turn,moved.x,moved.y,focal.x,focal.y].join(',');
          if(seen.has(key)) continue;
          seen.add(key);
          const cost=Math.hypot(share*dx+sx,share*dy+sy)+1.2*Math.hypot(-(1-share)*dx+sx,-(1-share)*dy+sy);
          options.push({moved,focal,cost:cost+Math.abs(delta)*.1+Math.abs(turn)*.001});
        }
      }
    }
  }
  options.sort((a,b)=>a.cost-b.cost);
  let refits=0;
  const held=items.filter(other=>other.id!==target.id && other.id!==item.id && fixedIds.has(other.id));
  const others=items.filter(other=>other.id!==target.id && other.id!==item.id);
  for(const {moved,focal} of options) {
    if(checkRoomLayout([moved,focal],room,door).length) continue;
    if(held.some(other=>footprintsOverlap(other,moved)||footprintsOverlap(other,focal))) continue;
    let trial=items.with(index,moved).with(targetIndex,focal);
    const clashes=others.some(other=>footprintsOverlap(other,moved)||footprintsOverlap(other,focal));
    if(clashes) {
      if(refits>=100) continue;
      refits++;
      trial=refit(trial,new Set([...fixedIds,item.id,target.id]));
      if(!trial) continue;
    }
    const actual=bearingOf(furnitureFacing(moved,trial,room).direction);
    if(Math.abs(angularError(actual,targetBearing(moved,focal)))>2) continue;
    if([...blockedFronts(trial,room)].some(problem=>!before.has(problem))) continue;
    return trial;
  }
  return items;
}
