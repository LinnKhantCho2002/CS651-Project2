import {staysInSuggestion} from '../../../shared/photo-evidence.js';
import {footprint, footprintsOverlap, round} from '../../../shared/layout-geometry.js';
import {proposedItems, validateSuggestion} from '../../../shared/layout-suggestions.js';

// Include the intended position, both walls, and places flush with a blocker.
// A bounded grid also supplies positions along irregular furniture outlines.
function axisPositions(target, limit, extent, blockers, axis, size) {
  const values = new Set([0, limit, target]);
  for (const item of blockers) {
    values.add(item[axis] - extent);
    values.add(item[axis] + footprint(item)[size]);
  }
  for (let i = 1; i < 12; i++) values.add(i * limit / 12);
  return [...new Set([...values].map(round))].filter(value => value >= 0 && value <= limit + 0.001);
}

function nearestFit(item, room, occupied) {
  for (const angle of [item.angle, 90 - item.angle]) {
    const oriented = {...item, angle};
    const {width, depth} = footprint(oriented);
    if (width > room.width || depth > room.depth) continue;
    const xs = axisPositions(item.x, room.width - width, width, occupied, 'x', 'width');
    const ys = axisPositions(item.y, room.depth - depth, depth, occupied, 'y', 'depth');
    const candidates = xs.flatMap(x => ys.map(y => ({x, y, distance: (x-item.x)**2 + (y-item.y)**2})));
    candidates.sort((a,b) => a.distance - b.distance);
    for (const {x, y} of candidates) {
      const position = {...oriented, x, y};
      if (!occupied.some(blocker => footprintsOverlap(position, blocker))) return position;
    }
  }
  throw new Error('A clear arrangement could not be found. Check furniture sizes and doorway clearance, then try again.');
}

export function fitSuggestedLayout(draft, placements) {
  // Check identity and size before adjusting anything. Fit larger pieces first
  // and return the original inventory order for comparison and saved versions.
  const proposed = proposedItems(draft, placements);
  const fixedIds = new Set(draft.review.inventory.filter(staysInSuggestion).map(entry => entry.id));
  const occupied = [draft.review.geometry.door, ...draft.items.filter(item => fixedIds.has(item.id))];
  const byArea = proposed.filter(item => !fixedIds.has(item.id)).sort((a,b) => b.width*b.depth - a.width*a.depth);
  for (const item of byArea) occupied.push(nearestFit(item, draft.room, occupied));
  return validateSuggestion(draft, occupied.slice(1));
}
