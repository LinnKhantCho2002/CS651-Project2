// Directions are relative to the printed plan, independent of the orbit camera.
import {appearance} from './furniture-appearance.js';
import {footprint,footprintsOverlap} from './layout-geometry.js';

export const directions = ['bottom','left','top','right'];
const vectors = [[0,1],[-1,0],[0,-1],[1,0]];
const directional = new Set(['sofa','armchair','chair','shelf','cabinet']);
const coffeeTable = /\b(coffee|cocktail)\s+table\b/i;

function center(item) {
  const box = footprint(item);
  return [item.x + box.width/2, item.y + box.depth/2];
}

export function furnitureFacing(item, items, room) {
  const {style} = appearance(item);
  if (!directional.has(style)) return null;
  if (directions.includes(item.facing)) return {direction:item.facing, source:'chosen'};
  const [x,y] = center(item);
  let target;
  let nearest = Infinity;
  for (const other of items) {
    const otherStyle = appearance(other).style;
    const relevant = style === 'chair' ? otherStyle === 'desk' || (otherStyle === 'table' && /dining/i.test(other.name))
      : (style === 'sofa' || style === 'armchair') && otherStyle === 'table' && coffeeTable.test(other.name);
    if (!relevant) continue;
    const [tx,ty] = center(other);
    const distance = Math.hypot(tx-x,ty-y);
    if (distance < nearest) {nearest=distance;target=other;}
  }
  const [tx,ty] = target ? center(target) : [room.width/2,room.depth/2];
  const box = footprint(item);
  const gaps = [room.depth-y-box.depth/2,x-box.width/2,y-box.depth/2,room.width-x-box.width/2];
  let best = -Infinity, direction = directions[item.angle===90 ? 1 : 0];
  for (const [i,[dx,dy]] of vectors.entries()) {
    // A long sofa or bookcase opens along its long edge. A single chair can turn either way.
    if (['sofa','shelf','cabinet'].includes(style) &&
        ((box.width > 1.35*box.depth && dx) || (box.depth > 1.35*box.width && dy))) continue;
    const towards = (dx*(tx-x)+dy*(ty-y))/(Math.hypot(tx-x,ty-y)||1);
    const score = towards - (gaps[i]<.25 ? 2.1 : 0);
    if (score > best) {best=score;direction=directions[i];}
  }
  return {direction,source:'estimated'};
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
  const {width,depth}=footprint(seat);
  const horizontal=direction==='left'||direction==='right';
  const space=horizontal
    ? {x:direction==='left'?seat.x-.4:seat.x+width,y:seat.y+depth/4,width:.4,depth:depth/2}
    : {x:seat.x+width/4,y:direction==='top'?seat.y-.4:seat.y+depth,width:width/2,depth:.4};
  return {direction,space};
}

export function seatingAccessNotes(items,room) {
  const notes=[];
  for (const seat of items) {
    const approach=seatApproach(seat,items,room);
    if (!approach) continue;
    const {direction,space}=approach;
    if(space.x<-.005 || space.y<-.005 || space.x+space.width>room.width+.005 || space.y+space.depth>room.depth+.005) {
      notes.push(`The front of ${seat.name} is within 40 cm of the ${direction} wall. Check that there is space to sit down.`);
    }
    for(const item of items) {
      if(item.id===seat.id || appearance(item).style==='rug') continue;
      if(footprintsOverlap(space,item)) notes.push(`${item.name} is within 40 cm of the middle of ${seat.name}’s front edge. Check the space between them.`);
    }
  }
  return notes;
}
