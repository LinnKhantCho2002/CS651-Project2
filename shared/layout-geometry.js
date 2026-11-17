// One geometry boundary for the server, editor and suggested layouts.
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
