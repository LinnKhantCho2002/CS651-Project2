import {round, validPlacement} from './layout-geometry.js';

export function photoPlacement(entry) {
  return entry?.sourcePhotoIds?.length && validPlacement(entry.placement) ? entry.placement : null;
}

export function validMeasurements(dimensions) {
  return dimensions && [dimensions.width, dimensions.depth].every(value => Number.isFinite(value) && value > 0 && value <= 20);
}

export function photoFootprint(entry, room) {
  const placement = photoPlacement(entry);
  if (!placement) return null;
  // The photo's extents follow the room axes. Store unrotated item dimensions.
  const across = Math.max(.01, round(placement.width * room.width));
  const down = Math.max(.01, round(placement.depth * room.depth));
  return {
    width: placement.angle === 90 ? down : across,
    depth: placement.angle === 90 ? across : down,
    ...(placement.outline ? {outline: placement.outline} : {}),
  };
}

export function reviewedFootprint(entry, room) {
  if (!entry) return null;
  const photo = photoFootprint(entry, room);
  const measured = entry.dimensions;
  if (!measured) return photo;
  if (!measured.confirmed || !validMeasurements(measured)) return null;
  return {...photo, width: measured.width, depth: measured.depth};
}

export function sameOutline(left, right) {
  if (!left || !right) return left === right;
  return left.length === right.length && left.every(({x, y}, index) => x === right[index].x && y === right[index].y);
}
