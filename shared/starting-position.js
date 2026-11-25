import {footprint} from './layout-geometry.js';
import {reviewedFootprint} from './reviewed-footprints.js';

export function validAnchor(anchor) {
  return anchor && [anchor.x, anchor.y].every(n => Number.isFinite(n) && n >= 0 && n <= 20 && Math.abs(n * 100 - Math.round(n * 100)) < 1e-8)
    && [0, 90].includes(anchor.angle) && ['measured', 'placed'].includes(anchor.source);
}

export function atAnchor(item, anchor) {
  return item && anchor && item.x === anchor.x && item.y === anchor.y && item.angle === anchor.angle;
}

export function anchorProblem(entry, room) {
  if (!entry.anchor && !entry.fixed) return '';
  if (!validAnchor(entry.anchor)) return 'Enter both starting distances in meters to the nearest centimeter.';
  const size = reviewedFootprint(entry, room);
  if (!size) return 'Confirm the footprint size before recording its starting position.';
  const box = footprint({...size, angle: entry.anchor.angle});
  if (entry.anchor.x + box.width > room.width + 1e-9 || entry.anchor.y + box.depth > room.depth + 1e-9)
    return 'The starting footprint crosses a wall. Check the distances, orientation, and size.';
  return '';
}
