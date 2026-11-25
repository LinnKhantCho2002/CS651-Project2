import {appearance} from './furniture-appearance.js';
import polygonClipping from 'polygon-clipping';

// One geometry boundary for the server, editor and suggested layouts.
export const round = value => Math.round(value * 100) / 100;
export const validAngle = value => Number.isInteger(value) && value >= 0 && value < 360;
export const normalizeAngle = degrees => ((Math.round(degrees) % 360) + 360) % 360;

// x/y locate the enclosing box. All renderers and collision checks transform
// the same local contour, including the offset of the rotated origin.
export function rotationFrame(item) {
  const radians=(item.angle || 0)*Math.PI/180;
  const c=Math.round(Math.cos(radians)*1e12)/1e12, s=Math.round(Math.sin(radians)*1e12)/1e12;
  if (item.shape==='round') {
    const r=item.width/2;
    return {c,s,ox:r*(1-c+s),oy:r*(1-s-c),width:item.width,depth:item.depth};
  }
  const points=item.outline || rectangle;
  const xs=points.map(p=>p.x*item.width*c-p.y*item.depth*s);
  const ys=points.map(p=>p.x*item.width*s+p.y*item.depth*c);
  const ox=-Math.min(...xs),oy=-Math.min(...ys);
  return {c,s,ox,oy,width:Math.max(...xs)+ox,depth:Math.max(...ys)+oy};
}
export function footprint(item) {
  if (!(item.angle % 180) || item.shape==='round') return {width:item.width,depth:item.depth};
  if (!(item.angle % 90)) return {width:item.depth,depth:item.width};
  const {width,depth}=rotationFrame(item);
  return {width,depth};
}
export const overlaps = (a, b) => a.x < b.x + b.width - .005 && a.x + a.width > b.x + .005 && a.y < b.y + b.depth - .005 && a.y + a.depth > b.y + .005;
const rectangle = [{x: 0, y: 0}, {x: 1, y: 0}, {x: 1, y: 1}, {x: 0, y: 1}];
const cross = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

function segmentsIntersect(a, b, c, d) {
  return ['x', 'y'].every(axis => Math.max(Math.min(a[axis], b[axis]), Math.min(c[axis], d[axis])) <=
    Math.min(Math.max(a[axis], b[axis]), Math.max(c[axis], d[axis]))) &&
    cross(a, b, c) * cross(a, b, d) <= 0 && cross(c, d, a) * cross(c, d, b) <= 0;
}

export const MAX_OUTLINE_POINTS = 32;

export function validOutline(points) {
  if (!Array.isArray(points) || points.length < 3 || points.length > MAX_OUTLINE_POINTS ||
      points.some(point => !point || !['x', 'y'].every(axis => Number.isFinite(point[axis]) && point[axis] >= 0 && point[axis] <= 1)) ||
      new Set(points.map(({x, y}) => `${x},${y}`)).size !== points.length ||
      !['x', 'y'].every(axis => points.some(point => point[axis] === 0) && points.some(point => point[axis] === 1))) return false;
  const next = index => points[(index + 1) % points.length];
  let twiceArea = 0;
  for (let index = 0; index < points.length; index++) {
    const a = points[index], b = next(index);
    twiceArea += a.x * b.y - a.y * b.x;
    for (let other = index + 2; other < points.length; other++) {
      if (index === 0 && other === points.length - 1) continue;
      if (segmentsIntersect(a, b, points[other], next(other))) return false;
    }
  }
  return Math.abs(twiceArea) > .001;
}

// Stored vertices use the unrotated item frame. The item's position always
// refers to the top left of the rotated bounding box.
export function footprintVertices(item) {
  const {c,s,ox,oy}=rotationFrame(item);
  return (item.outline || rectangle).map(({x,y})=>[ox+c*x*item.width-s*y*item.depth,oy+s*x*item.width+c*y*item.depth]);
}

// Test the actual circular edge, including against concave photo outlines.
function circleIntersects(circle, other) {
  const radius = circle.width / 2;
  const cx = circle.x + radius, cy = circle.y + radius;
  if (other.shape === 'round') {
    const r = other.width / 2;
    return Math.hypot(cx - other.x - r, cy - other.y - r) < radius + r - 1e-9;
  }
  const vertices = footprintVertices(other);
  const x = cx - other.x, y = cy - other.y;
  let inside = false;
  for (let i = 0; i < vertices.length; i++) {
    const [ax, ay] = vertices[i], [bx, by] = vertices[(i + 1) % vertices.length];
    const dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    if (Math.hypot(ax + t * dx - x, ay + t * dy - y) < radius - 1e-9) return true;
    if ((ay > y) !== (by > y) && x < ax + (y - ay) * dx / dy) inside = !inside;
  }
  return inside;
}

export function validItemShape(item) {
  if (item.shape === undefined) return true;
  if (item.outline !== undefined) return false;
  return item.shape === 'rectangle' || (item.shape === 'round' && item.width === item.depth);
}

export function footprintsOverlap(left, right) {
  if (!overlaps({...left, ...footprint(left)}, {...right, ...footprint(right)})) return false;
  if (left.shape === 'round') return circleIntersects(left, right);
  if (right.shape === 'round') return circleIntersects(right, left);
  if (!left.outline && !right.outline && !(left.angle % 90) && !(right.angle % 90)) return true;
  const ring = item => [footprintVertices(item).map(([x, y]) => [item.x + x, item.y + y])];
  return polygonClipping.intersection(ring(left), ring(right)).length > 0;
}
// Rugs may sit under furniture. Keep perimeter and doorway checks independent.
export function placementConflict(a,b) {
  if(a.id && b.id && (appearance(a).style==='rug' || appearance(b).style==='rug')) return false;
  return footprintsOverlap(a,b);
}
export function clampItem(item, room) {
  const box = footprint(item);
  return {...item, x: round(Math.max(0, Math.min(room.width - box.width, item.x))), y: round(Math.max(0, Math.min(room.depth - box.depth, item.y)))};
}
export function validPlacement(value) {
  return value && ['x', 'y', 'width', 'depth'].every(key => Number.isFinite(value[key])) &&
    value.x >= 0 && value.y >= 0 && value.width > 0 && value.depth > 0 &&
    value.x + value.width <= 1.000001 && value.y + value.depth <= 1.000001 && [0, 90].includes(value.angle) &&
    (value.outline === undefined || validOutline(value.outline));
}
export function validRoom(room) {return room && ['width', 'depth'].every(key => Number.isFinite(room[key]) && room[key] >= .2 && room[key] <= 20);}
export function validDoor(door, room) {
  return door && ['x', 'y', 'width', 'depth'].every(key => Number.isFinite(door[key])) && door.x >= 0 && door.y >= 0 && door.width > 0 && door.depth > 0 &&
    door.x + door.width <= room.width + .000001 && door.y + door.depth <= room.depth + .000001;
}
export function checkRoomLayout(items, room, door = null) {
  const boxes = items.map(item => ({...item, ...footprint(item)})), warnings = [];
  for (let a = 0; a < items.length; a++) for (let b = a + 1; b < items.length; b++) if (placementConflict(items[a], items[b])) warnings.push(`${items[a].name} overlaps ${items[b].name.toLowerCase()}.`);
  for (const [index, box] of boxes.entries()) {
    if (box.x < -.005 || box.y < -.005 || box.x + box.width > room.width + .005 || box.y + box.depth > room.depth + .005) warnings.push(`${box.name} extends beyond the room. Check its size and position.`);
    if (door && footprintsOverlap(items[index], door)) warnings.push(`${box.name} overlaps the confirmed doorway area.`);
  }
  if (door && !validDoor(door, room)) warnings.push('The doorway area extends beyond the room. Check the room and doorway measurements.');
  return warnings;
}

// Wall offsets run left-to-right on horizontal walls and top-to-bottom on vertical walls.
export function validWindows(windows = [], room) {
  return Array.isArray(windows) && windows.length <= 12 && windows.every(w =>
    w && ['top','bottom','left','right'].includes(w.wall) && Number.isFinite(w.offset) &&
    Number.isFinite(w.length) && w.offset >= 0 && w.length > 0 &&
    w.offset + w.length <= (['top','bottom'].includes(w.wall) ? room.width : room.depth) + 0.000001);
}
