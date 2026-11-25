import {seatApproach,bearingOf,furnitureFacing,targetBearing,seatingAccessNotes} from '../../../shared/furniture-facing.js';
import {appearance} from '../../../shared/furniture-appearance.js';
import {staysInSuggestion} from '../../../shared/photo-evidence.js';
import {footprint, footprintsOverlap, round,normalizeAngle,checkRoomLayout} from '../../../shared/layout-geometry.js';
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
      if (occupied.some(blocker=>footprintsOverlap(position,blocker))) continue;
      closest ??= {position,distance:Math.sqrt(distance)};
      if (!isRug && approaches.some(space=>footprintsOverlap(position,space))) continue;
      const space=seatApproach(position,proposed,room)?.space;
      if (space) {
        const extent=footprint(space);
        if (space.x<-.001 || space.y<-.001 || space.x+extent.width>room.width+.001 || space.y+extent.depth>room.depth+.001 ||
          occupied.some(other=>other.id && appearance(other).style!=='rug' && footprintsOverlap(space,other))) continue;
      }
      return position;
    }
    fallback ??= closest?.position;
  }
  if (fallback) return fallback;
  throw new Error('A clear arrangement could not be found. Check furniture sizes and doorway clearance, then try again.');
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
  const items=occupied.slice(1);
  // Refine the angle after fitting: a target's final center can differ from
  // the model proposal. Keep the center and test the actual rotated perimeter.
  for(const [index,item] of items.entries()) {
    const target=items.find(other=>other.id===item.faceTargetId);
    if(!target || fixedIds.has(item.id) || item.facing!=null) continue;
    const front=furnitureFacing(item,items,draft.room);
    if(!front) continue;
    const desired=targetBearing(item,target);
    const correction=normalizeAngle(desired-bearingOf(front.direction)+180)-180;
    const before=footprint(item);
    for(const offset of [0,-5,5,-10,10,-15,15]) {
      if(Math.abs(offset)>=Math.abs(correction)) break;
      const rotated={...item,angle:normalizeAngle(item.angle+correction+offset)};
      const after=footprint(rotated);
      rotated.x=round(item.x+(before.width-after.width)/2);
      rotated.y=round(item.y+(before.depth-after.depth)/2);
      if(rotated.x<0 || rotated.y<0) continue;
      const trial=items.with(index,rotated);
      if(checkRoomLayout(trial,draft.room,draft.review.geometry.door).length) continue;
      if(seatApproach(rotated,trial,draft.room) && seatingAccessNotes(trial,draft.room).length>seatingAccessNotes(items,draft.room).length) continue;
      items[index]=rotated;
      break;
    }
  }
  return validateSuggestion(draft, items);
}
