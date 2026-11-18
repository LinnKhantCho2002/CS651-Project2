// Geometry is intentionally independent of React and the model. Photo placement
// is a provisional footprint in one shared, top-down rectangular room frame.
import {round, footprint, overlaps, clampItem, validPlacement, validRoom, validDoor, checkRoomLayout} from '../../shared/layout-geometry.js';
export {round, footprint, overlaps, clampItem, validPlacement, validRoom, validDoor, checkRoomLayout};
const palette = ['#7b9277', '#cfac89', '#b3835c', '#a5af98', '#c5ac8b', '#a9bec0', '#c9acb6'];
function fallbackSize(name) {
  if (/sofa|couch/i.test(name)) return {width: 2, depth: .9};
  if (/bed/i.test(name)) return {width: 1.5, depth: 2};
  if (/dining/i.test(name)) return {width: 1.5, depth: 1};
  if (/coffee|table|desk|console|tv/i.test(name)) return {width: 1.2, depth: .6};
  if (/shelf|cabinet|wardrobe/i.test(name)) return {width: 1, depth: .4};
  return {width: .75, depth: .75};
}
export function furnitureSize(entry, room) {
  if (entry.dimensions) return {...entry.dimensions};
  const p = entry.placement;
  if (!validPlacement(p)) return {...fallbackSize(entry.name), confirmed: false};
  // The model supplies the rotated footprint along room axes. The canvas stores
  // unrotated furniture dimensions and applies angle exactly once.
  return {width: Math.max(.01, round(p.angle === 90 ? p.depth * room.depth : p.width * room.width)),
    depth: Math.max(.01, round(p.angle === 90 ? p.width * room.width : p.depth * room.depth)), confirmed: false};
}
export function layoutProblem(review) {
  if (!review || !validRoom(review.geometry)) return 'Enter room dimensions between 0.2 and 20 meters.';
  if (!review.inventory.length) return 'Add at least one furniture item to build your layout.';
  if (review.inventory.length > 100 || new Set(review.inventory.map(item => item.id)).size !== review.inventory.length) return 'Use at most 100 furniture items with distinct identifiers.';
  if (!review.inventory.every(entry => entry.name.trim())) return 'Name or remove each furniture entry before building your layout.';
  if (!review.geometry.confirmed || !review.geometry.door.confirmed) return 'Confirm the room dimensions and doorway area before building your layout.';
  if (!validDoor(review.geometry.door, review.geometry)) return 'The confirmed doorway area must fit inside the room.';
  if (review.inventory.some(entry => {const d = furnitureSize(entry, review.geometry); return ![d.width, d.depth].every(n => Number.isFinite(n) && n > 0 && n <= 20);})) return 'Furniture width and depth must be greater than zero and at most 20 meters.';
  return '';
}
export function layoutSignature(review) {
  if (!review) return '';
  return JSON.stringify({analysisId: review.analysisId, geometry: review.geometry, inventory: review.inventory.map(({id, name, placement, dimensions}) => ({id, name, placement, dimensions}))});
}
export function buildRoomLayout(review) {
  const problem = layoutProblem(review); if (problem) throw new Error(problem);
  const {width, depth, door} = review.geometry, room = {width, depth}, items = [];
  // Place photo estimates first so any unresolved items use the remaining space.
  const ordered = [...review.inventory].sort((a, b) => Number(Boolean(validPlacement(b.placement))) - Number(Boolean(validPlacement(a.placement))));
  for (const entry of ordered) {
    const index = review.inventory.indexOf(entry), p = validPlacement(entry.placement) ? entry.placement : null;
    const dims = furnitureSize(entry, room);
    let item = {id: entry.id, name: entry.name.trim(), x: p ? p.x * width : 0, y: p ? p.y * depth : 0,
      width: Math.max(.01, dims.width), depth: Math.max(.01, dims.depth), angle: p?.angle || 0, color: palette[index % palette.length]};
    if (!p) {
      const box = footprint(item); let found = false;
      for (let row = 0; row <= 20 && !found; row++) for (let col = 0; col <= 20 && !found; col++) {
        const candidate = {x: round(col * Math.max(0, width - box.width) / 20), y: round(row * Math.max(0, depth - box.depth) / 20), ...box};
        if (box.width <= width && box.depth <= depth && !overlaps(candidate, door) && !items.some(other => overlaps(candidate, {...other, ...footprint(other)}))) {item = {...item, x: candidate.x, y: candidate.y}; found = true;}
      }
    }
    // Never shrink furniture or silently discard a conflict to manufacture fit.
    items.push(clampItem(item, room));
  }
  items.sort((a, b) => review.inventory.findIndex(entry => entry.id === a.id) - review.inventory.findIndex(entry => entry.id === b.id));
  return {room, items, layout: {source: 'photo-estimate', analysisId: review.analysisId,
    door: {x: door.x, y: door.y, width: door.width, depth: door.depth},
    startingRoom: {...room}, startingItems: items.map(item => ({...item})),
    reviewSignature: layoutSignature(review),
    photoPlacementCount: review.inventory.filter(entry => validPlacement(entry.placement)).length,
    estimatedSizeCount: review.inventory.filter(entry => !entry.dimensions?.confirmed).length}};
}
