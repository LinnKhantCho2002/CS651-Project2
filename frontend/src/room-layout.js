// Geometry is intentionally independent of React and the model. Photo placement
// is a provisional footprint in one shared, top-down rectangular room frame.
export const round = value => Math.round(value * 100) / 100;
export const footprint = item => item.angle === 90 ? {width: item.depth, depth: item.width} : {width: item.width, depth: item.depth};
export const overlaps = (a, b) => a.x < b.x + b.width - .005 && a.x + a.width > b.x + .005 && a.y < b.y + b.depth - .005 && a.y + a.depth > b.y + .005;
export function clampItem(item, room) {
  const box = footprint(item);
  return {...item, x: round(Math.max(0, Math.min(room.width - box.width, item.x))), y: round(Math.max(0, Math.min(room.depth - box.depth, item.y)))};
}
export function validPlacement(value) {
  return value && ['x', 'y', 'width', 'depth'].every(key => Number.isFinite(value[key])) &&
    value.x >= 0 && value.y >= 0 && value.width > 0 && value.depth > 0 &&
    value.x + value.width <= 1.000001 && value.y + value.depth <= 1.000001 && [0, 90].includes(value.angle);
}
export function validRoom(room) {return room && ['width', 'depth'].every(key => Number.isFinite(room[key]) && room[key] >= .2 && room[key] <= 20);}
export function validDoor(door, room) {
  return door && ['x', 'y', 'width', 'depth'].every(key => Number.isFinite(door[key])) && door.x >= 0 && door.y >= 0 && door.width > 0 && door.depth > 0 &&
    door.x + door.width <= room.width + .000001 && door.y + door.depth <= room.depth + .000001;
}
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
export function checkRoomLayout(items, room, door = null) {
  const boxes = items.map(item => ({...item, ...footprint(item)})), warnings = [];
  for (let a = 0; a < boxes.length; a++) for (let b = a + 1; b < boxes.length; b++) if (overlaps(boxes[a], boxes[b])) warnings.push(`${boxes[a].name} overlaps ${boxes[b].name.toLowerCase()}.`);
  for (const box of boxes) {
    if (box.x < -.005 || box.y < -.005 || box.x + box.width > room.width + .005 || box.y + box.depth > room.depth + .005) warnings.push(`${box.name} extends beyond the room. Check its size and position.`);
    if (door && overlaps(box, door)) warnings.push(`${box.name} overlaps the confirmed doorway area.`);
  }
  if (door && !validDoor(door, room)) warnings.push('The doorway area extends beyond the room. Check the room and doorway measurements.');
  return warnings;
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
