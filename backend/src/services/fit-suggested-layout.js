import {checkDesk} from '../../../shared/desk-access.js';
import {fitFacingTarget} from './fit-facing-target.js';
import {seatApproach,seatingAccessNotes} from '../../../shared/furniture-facing.js';
import {appearance} from '../../../shared/furniture-appearance.js';
import {staysInSuggestion} from '../../../shared/photo-evidence.js';
import {footprint, placementConflict, round} from '../../../shared/layout-geometry.js';
import {proposedItems, validateSuggestion} from '../../../shared/layout-suggestions.js';

// Include the intended position, both walls, and places flush with a blocker.
// A bounded grid also supplies positions along irregular furniture outlines.
function axisPositions(target, limit, extent, blockers, axis, size) {
  const values = new Set([0, limit, target]);
  for (const item of blockers) {
    values.add(item[axis] - extent);
    values.add(item[axis] + footprint(item)[size]);
  }
  for (let i = 1; i < 12; i++) values.add(i * limit / 12);
  return [...new Set([...values].map(round))].filter(value => value >= 0 && value <= limit + 0.001);
}

function nearestFit(item, room, occupied, approaches, proposed) {
  let fallback=null;
  for (const angle of item.facing != null ? [item.angle] : [item.angle,(item.angle+90)%360,(item.angle+270)%360,(item.angle+180)%360]) {
    const oriented = {...item, angle};
    const {width, depth} = footprint(oriented);
    if (width > room.width || depth > room.depth) continue;
    const edges = occupied.concat(approaches);
    const xs = axisPositions(item.x, room.width - width, width, edges, 'x', 'width');
    const ys = axisPositions(item.y, room.depth - depth, depth, edges, 'y', 'depth');
    const candidates = xs.flatMap(x => ys.map(y => ({x, y, distance: (x-item.x)**2 + (y-item.y)**2})));
    candidates.sort((a,b) => a.distance - b.distance);
    let closest=null;
    const isRug=appearance(item).style==='rug';
    for (const {x, y, distance} of candidates) {
      // Prefer a clear seating edge if it needs only a small local adjustment.
      if (closest && Math.sqrt(distance)>closest.distance+.6) break;
      const position = {...oriented, x, y};
      if (occupied.some(blocker=>placementConflict(position,blocker))) continue;
      closest ??= {position,distance:Math.sqrt(distance)};
      if (!isRug && approaches.some(space=>placementConflict(position,space))) continue;
      const space=seatApproach(position,proposed,room)?.space;
      if (space) {
        const extent=footprint(space);
        if (space.x<-.001 || space.y<-.001 || space.x+extent.width>room.width+.001 || space.y+extent.depth>room.depth+.001 ||
          occupied.some(other=>other.id && appearance(other).style!=='rug' && placementConflict(space,other))) continue;
      }
      return position;
    }
    fallback ??= closest?.position;
  }
  if (fallback) return fallback;
  throw new Error('A clear arrangement could not be found. Check furniture sizes and doorway clearance, then try again.');
}

function fitNeighbors(trial,locked,room,door) {
  const placed=trial.filter(other=>locked.has(other.id));
  const occupied=[door,...placed];
  const approaches=placed.map(other=>seatApproach(other,trial,room)?.space).filter(Boolean);
  try {
    for(const other of trial.filter(entry=>!locked.has(entry.id))) {
      const next=nearestFit(other,room,occupied,approaches,trial);
      if(Math.hypot(next.x-other.x,next.y-other.y)>.9) return null;
      occupied.push(next);
      const front=seatApproach(next,trial,room);
      if(front) approaches.push(front.space);
    }
  } catch {return null;}
  return trial.map(other=>occupied.find(entry=>entry.id===other.id));
}

// Try the four working edges, keeping the rest of the checked layout in place.
function fitDeskChairs(items,room,door,locked) {
  const desks=items.filter(item=>appearance(item).style==='desk');
  for(const desk of desks) {
    const initial=checkDesk(items,room,door,desk.id),chair=initial.chair;
    if(!chair || initial.usable || locked.has(chair.id))continue;
    const frame=footprint(desk),candidates=[];
    for(const angle of chair.facing!=null?[chair.angle]:[chair.angle,(chair.angle+90)%360]) {
      const size=footprint({...chair,angle});
      for(const fraction of [.5,.3,.7]) {
        const x=desk.x+frame.width*fraction-size.width/2,y=desk.y+frame.depth*fraction-size.depth/2;
        for(const [left,top] of [[x,desk.y+frame.depth+.08],[x,desk.y-size.depth-.08],[desk.x+frame.width+.08,y],[desk.x-size.width-.08,y]]) {
          if(left<0 || top<0 || left+size.width>room.width || top+size.depth>room.depth)continue;
          const pose={...chair,x:round(left),y:round(top),angle};
          if(placementConflict(pose,door)||items.some(i=>i!==chair&&placementConflict(pose,i)))continue;
          candidates.push(pose);
        }
      }
    }
    const distance=pose=>Math.hypot(pose.x-chair.x,pose.y-chair.y);
    candidates.sort((a,b)=>distance(a)-distance(b));
    const seatWarnings=new Set(seatingAccessNotes(items,room));
    const otherClear=desks.filter(other=>other!==desk && checkDesk(items,room,door,other.id).usable);
    for(const candidate of candidates) {
      const trial=items.map(item=>item===chair?candidate:item);
      if(!checkDesk(trial,room,door,desk.id).usable || otherClear.some(other=>!checkDesk(trial,room,door,other.id).usable))continue;
      if(seatingAccessNotes(trial,room).some(note=>!seatWarnings.has(note)))continue;
      items=trial;
      break;
    }
  }
  return items;
}

export function fitSuggestedLayout(draft, placements) {
  // Check identity and size before adjusting anything. Fit larger pieces first
  // and return the original inventory order for comparison and saved versions.
  const proposed = proposedItems(draft, placements);
  const fixedIds = new Set(draft.review.inventory.filter(staysInSuggestion).map(entry => entry.id));
  const occupied = [draft.review.geometry.door, ...draft.items.filter(item => fixedIds.has(item.id))];
  const byArea = proposed.filter(item => !fixedIds.has(item.id)).sort((a,b) => b.width*b.depth - a.width*a.depth);
  const approaches=occupied.slice(1).map(item=>seatApproach(item,proposed,draft.room)?.space).filter(Boolean);
  for (const item of byArea) {
    const placed=nearestFit(item,draft.room,occupied,approaches,proposed);
    occupied.push(placed);
    const approach=seatApproach(placed,proposed,draft.room);
    if (approach) approaches.push(approach.space);
  }
  let items=occupied.slice(1);
  const locked=new Set(fixedIds);
  for(let index=0;index<items.length;index++) {
    const target=items[index].faceTargetId;
    if(!target) continue;
    items=fitFacingTarget(items,index,draft.room,draft.review.geometry.door,locked,
      (trial,held)=>fitNeighbors(trial,held,draft.room,draft.review.geometry.door));
    locked.add(items[index].id);
    locked.add(target);
  }
  return validateSuggestion(draft,fitDeskChairs(items,draft.room,draft.review.geometry.door,locked));
}
