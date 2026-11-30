import {round, validPlacement} from './layout-geometry.js';

export function photoPlacement(entry) {
  return entry?.sourcePhotoIds?.length && validPlacement(entry.placement) ? entry.placement : null;
}

export function validMeasurements(dimensions) {
  return dimensions && [dimensions.width, dimensions.depth].every(value => Number.isFinite(value) && value > 0 && value <= 20);
}

export function photoFootprint(entry, room) {
  const placement = photoPlacement(entry);
  const estimate = entry?.sizeEstimate;
  if (!placement && !estimate) return null;
  const span = estimate || placement;
  // The photo's extents follow the room axes. Store unrotated item dimensions.
  const across = Math.max(.01, round(span.width * room.width));
  const down = Math.max(.01, round(span.depth * room.depth));
  return {
    width: placement?.angle === 90 ? down : across,
    depth: placement?.angle === 90 ? across : down,
    ...(placement?.outline ? {outline: placement.outline} : {}),
  };
}

export function shapedFootprint(size, shape, diameter) {
  if (!size || !shape) return size;
  if (shape === 'round') {
    const d = diameter ?? Math.min(size.width, size.depth);
    return {shape, width: d, depth: d};
  }
  return {shape, width: size.width, depth: size.depth};
}

// A placeholder gives an unscaled furnishing a visible, editable footprint.
function placeholderFootprint(room) {
  return {width: Math.min(0.8, room.width), depth: Math.min(0.8, room.depth)};
}

export function reviewedFootprint(entry, room) {
  if (!entry) return null;
  const photo = entry.customFootprint || photoFootprint(entry, room) || (room.scaleMode === 'estimated' && placeholderFootprint(room));
  const measured = entry.dimensions;
  if (!measured) return shapedFootprint(photo && {...photo,...entry.measuredAxes}, entry.shape, entry.diameter);
  if (!measured.confirmed || !validMeasurements(measured)) return null;
  return shapedFootprint({...photo, width: measured.width, depth: measured.depth}, entry.shape, entry.diameter);
}

export function sameOutline(left, right) {
  if (!left || !right) return left === right;
  return left.length === right.length && left.every(({x, y}, index) => x === right[index].x && y === right[index].y);
}
