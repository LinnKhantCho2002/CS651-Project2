// Directions are relative to the printed plan, independent of the orbit camera.
import {appearance} from './furniture-appearance.js';
import {footprint,footprintsOverlap,normalizeAngle,rotationFrame} from './layout-geometry.js';

export const directions = ['bottom','left','top','right'];
const directional = new Set(['sofa','armchair','chair','shelf','cabinet','bed','screen']);
const coffeeTable = /\b(coffee|cocktail)\s+table\b/i;

function center(item) {
  const box = footprint(item);
  return [item.x + box.width/2, item.y + box.depth/2];
}

// Bearings run clockwise from the top edge of the printed plan.
export const bearingOf = direction => directions.includes(direction)
  ? (directions.indexOf(direction)*90+180)%360 : Number.parseFloat(direction);
export const directionOf = degrees => {
  const angle=normalizeAngle(degrees);
  return angle%90 ? `${angle}°` : directions[((angle+180)%360)/90];
};
export function targetBearing(item,target) {
  const [x,y]=center(item),[tx,ty]=center(target);
  return normalizeAngle(Math.atan2(tx-x,y-ty)*180/Math.PI);
}

export function furnitureFacing(item, items, room) {
  const {style} = appearance(item);
  if (!directional.has(style)) return null;
  if (item.facing != null) return {direction:directionOf(bearingOf(item.facing)),source:'chosen'};
  const requested=items.find(other=>other.id===item.faceTargetId && other.id!==item.id);
  if (!requested && item.photoFacing) return {direction:directionOf(bearingOf(item.photoFacing)+item.angle),source:'photo estimate'};
  const [x,y] = center(item);
  let target=requested;
  if (!target) {
    let nearest=Infinity;
    for (const other of items) {
      const otherStyle=appearance(other).style;
      const relevant=style==='chair' ? otherStyle==='desk' || (otherStyle==='table' && /dining/i.test(other.name))
        : (style==='sofa'||style==='armchair') && otherStyle==='table' && coffeeTable.test(other.name);
      if (!relevant) continue;
      const [tx,ty]=center(other),distance=Math.hypot(tx-x,ty-y);
      if(distance<nearest) {nearest=distance;target=other;}
    }
  }
  const [tx,ty]=target ? center(target) : [room.width/2,room.depth/2];
  let best=-Infinity, direction='bottom';
  for (const local of directions) {
    const sideways=local==='left'||local==='right';
    if (['sofa','shelf','cabinet','screen'].includes(style) &&
      ((item.width>1.35*item.depth && sideways)||(item.depth>1.35*item.width && !sideways))) continue;
    if(style==='bed' && ((item.depth>1.35*item.width && sideways)||(item.width>1.35*item.depth && !sideways))) continue;
    const angle=normalizeAngle(bearingOf(local)+item.angle);
    const dx=Math.sin(angle*Math.PI/180),dy=-Math.cos(angle*Math.PI/180);
    const extent=(sideways ? item.width : item.depth)/2;
    const fx=x+dx*(extent+.25),fy=y+dy*(extent+.25);
    const wall=fx<0 || fy<0 || fx>room.width || fy>room.depth;
    const score=(dx*(tx-x)+dy*(ty-y))/(Math.hypot(tx-x,ty-y)||1)-(wall?2.1:0);
    if(score>best) {best=score;direction=directionOf(angle);}
  }
  return {direction,source:requested?'requested target':'estimated'};
}

export function seatingSizeNotes(items, inventory=[]) {
  const entries = new Map(inventory.map(entry=>[entry.id,entry]));
  return items.flatMap(item=>{
    const entry=entries.get(item.id);
    if (!entry || entry.dimensions?.confirmed) return [];
    const style=appearance(item).style;
    const short=Math.min(item.width,item.depth),long=Math.max(item.width,item.depth);
    if (!(style==='chair' && long>1.4 && long>1.7*short) && !(style==='sofa' && short>1.6)) return [];
    return [`${item.name} has an estimated footprint of ${item.width.toFixed(2)} × ${item.depth.toFixed(2)} m. Check its width and depth in the room.`];
  });
}

// Inspect the middle half of a seat's front edge for the first 40 cm.
// This is a layout cue; the saved footprints may themselves be estimates.
export function seatApproach(seat,items,room) {
  if (!['sofa','armchair'].includes(appearance(seat).style)) return null;
  const {direction}=furnitureFacing(seat,items,room);
  const bearing=bearingOf(direction),r=bearing*Math.PI/180;
  const local=normalizeAngle(bearing-seat.angle);
  const sideways=local===90 || local===270;
  const reach=(sideways ? seat.width : seat.depth)/2+.2;
  const {c,s,ox,oy}=rotationFrame(seat);
  const x=seat.x+ox+(c*seat.width-s*seat.depth)/2;
  const y=seat.y+oy+(s*seat.width+c*seat.depth)/2;
  const space={width:(sideways ? seat.depth : seat.width)/2,depth:.4,angle:bearing};
  const box=footprint(space);
  space.x=x+Math.sin(r)*reach-box.width/2;
  space.y=y-Math.cos(r)*reach-box.depth/2;
  return {direction,space};
}

export function seatingAccessNotes(items,room) {
  const notes=[];
  for (const seat of items) {
    const target=items.find(item=>item.id===seat.faceTargetId);
    if(target) {
      const facing=furnitureFacing(seat,items,room);
      if(facing && Math.abs(normalizeAngle(bearingOf(facing.direction)-targetBearing(seat,target)+180)-180)>25)
        notes.push(`${seat.name} does not face ${target.name} directly. Check its rotation and nearby clearance.`);
    }
    const approach=seatApproach(seat,items,room);
    if (!approach) continue;
    const {direction,space}=approach;
    const box=footprint(space);
    if(space.x<-.005 || space.y<-.005 || space.x+box.width>room.width+.005 || space.y+box.depth>room.depth+.005) {
      notes.push(`The front of ${seat.name} is within 40 cm of ${directions.includes(direction)?`the ${direction} wall`:'a wall'}. Check that there is space to sit down.`);
    }
    for(const item of items) {
      if(item.id===seat.id || appearance(item).style==='rug') continue;
      if(footprintsOverlap(space,item)) notes.push(`${item.name} is within 40 cm of the middle of ${seat.name}’s front edge. Check the space between them.`);
    }
  }
  return notes;
}
