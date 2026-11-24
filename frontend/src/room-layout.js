// Geometry is intentionally independent of React and the model. Photo placement
// is a provisional footprint in one shared, top-down rectangular room frame.
import {round, footprint, footprintsOverlap, clampItem, validRoom, validDoor, validWindows} from '../../shared/layout-geometry.js';
import {photoPlacement, reviewedFootprint} from '../../shared/reviewed-footprints.js';
export {round, footprint, overlaps, clampItem, validPlacement, validRoom, validDoor, checkRoomLayout} from '../../shared/layout-geometry.js';
const palette = ['#7b9277', '#cfac89', '#b3835c', '#a5af98', '#c5ac8b', '#a9bec0', '#c9acb6'];
export function layoutProblem(review) {
  if (!review || !validRoom(review.geometry)) return 'Enter room dimensions between 0.2 and 20 meters.';
  if (!validWindows(review.geometry.windows, review.geometry)) return 'Each window must fit along its selected wall.';
  if (!review.inventory.length) return 'Add at least one furniture item to build your layout.';
  if (review.inventory.length > 100 || new Set(review.inventory.map(item => item.id)).size !== review.inventory.length) return 'Use at most 100 furniture items with distinct identifiers.';
  if (!review.inventory.every(entry => entry.name.trim())) return 'Name or remove each furniture entry before building your layout.';
  if (!review.geometry.confirmed || !review.geometry.door.confirmed) return 'Confirm the room dimensions and doorway area before building your layout.';
  if (!validDoor(review.geometry.door, review.geometry)) return 'The confirmed doorway area must fit inside the room.';
  const unresolved = review.inventory.find(entry => !reviewedFootprint(entry, review.geometry));
  if (unresolved) return `Enter and confirm the width and depth of ${unresolved.name} before building the layout.`;
  return '';
}
export function layoutSignature(review) {
  if (!review) return '';
  return JSON.stringify({analysisId: review.analysisId, geometry: review.geometry, inventory: review.inventory.map(({id, name, placement, dimensions, shape, diameter, customFootprint}) => ({id, name, placement, dimensions, shape, diameter, customFootprint}))});
}
export function buildRoomLayout(review) {
  const problem = layoutProblem(review); if (problem) throw new Error(problem);
  const {width, depth, door} = review.geometry, room = {width, depth}, items = [];
  // Place photo estimates first so measured items can use the remaining space.
  const ordered = [...review.inventory].sort((a, b) => Number(Boolean(photoPlacement(b))) - Number(Boolean(photoPlacement(a))));
  for (const entry of ordered) {
    const index = review.inventory.indexOf(entry), p = photoPlacement(entry);
    let item = {id: entry.id, name: entry.name.trim(), x: p ? p.x * width : 0, y: p ? p.y * depth : 0,
      ...structuredClone(reviewedFootprint(entry, room)), angle: p?.angle || 0, color: palette[index % palette.length]};
    if (!p) {
      const box = footprint(item); let found = false;
      for (let row = 0; row <= 20 && !found; row++) for (let col = 0; col <= 20 && !found; col++) {
        const candidate = {...item, x: round(col * Math.max(0, width - box.width) / 20), y: round(row * Math.max(0, depth - box.depth) / 20)};
        if (box.width <= width && box.depth <= depth && !footprintsOverlap(candidate, door) && !items.some(other => footprintsOverlap(candidate, other))) {item = candidate; found = true;}
      }
    }
    // Never shrink furniture or silently discard a conflict to manufacture fit.
    items.push(clampItem(item, room));
  }
  items.sort((a, b) => review.inventory.findIndex(entry => entry.id === a.id) - review.inventory.findIndex(entry => entry.id === b.id));
  return {room, items, layout: {source: 'photo-estimate', analysisId: review.analysisId,
    door: {x: door.x, y: door.y, width: door.width, depth: door.depth},
    startingRoom: {...room}, startingItems: structuredClone(items),
    reviewSignature: layoutSignature(review),
    photoPlacementCount: review.inventory.filter(photoPlacement).length,
    estimatedSizeCount: review.inventory.filter(entry => !entry.dimensions?.confirmed).length}};
}
