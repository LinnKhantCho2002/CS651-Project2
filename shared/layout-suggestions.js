import {staysInSuggestion} from './photo-evidence.js';
import {anchorProblem, atAnchor} from './starting-position.js';
import {planningItem} from './furniture-appearance.js';
import {checkRoomLayout, validAngle, validRoom, validDoor, round} from './layout-geometry.js';
import {reviewedFootprint, sameOutline} from './reviewed-footprints.js';

// This signature is a local change detector, never an authorization token.
export function suggestionSignature(draft) {
  return JSON.stringify({room: draft.room, items: draft.items.map(planningItem), review: draft.review});
}
export function planningProblem(draft) {
  const {room, items, review} = draft || {};
  if (!review) return 'Analyze and review your room before requesting a suggestion.';
  if (!validRoom(room) || !review.geometry?.door || (review.geometry.scaleMode !== 'estimated' && (!review.geometry.confirmed || !review.geometry.door.confirmed))) return 'Confirm the room dimensions and doorway clearance first.';
  if (room.width !== review.geometry.width || room.depth !== review.geometry.depth) return 'Update the reviewed room dimensions to match the editor before requesting a suggestion.';
  if (!validDoor(review.geometry.door, room)) return 'The confirmed doorway area must fit inside the room.';
  if (!Array.isArray(items) || !items.length || items.length > 20) return 'Suggestions support between 1 and 20 furniture items.';
  if (new Set(items.map(item => item.id)).size !== items.length || items.some(item => !['width', 'depth'].every(key => Number.isFinite(item[key]) && item[key] > 0 && item[key] <= 20))) return 'Check furniture identifiers and dimensions before requesting a suggestion.';
  if (items.some(item => !((item.width <= room.width && item.depth <= room.depth) || (item.depth <= room.width && item.width <= room.depth)))) return 'An item is larger than the room in both orientations. Check its dimensions before requesting a suggestion.';
  if (!review.audio?.goals?.some(goal => typeof goal === 'string' && goal.trim())) return 'Add at least one reviewed room goal.';
  const inventory = new Map(review.inventory?.map(entry => [entry.id, entry]));
  if (inventory.size !== items.length) return 'Update the editable layout to match the reviewed furniture.';
  const remaining = items.find(item => {
    const source = reviewedFootprint(inventory.get(item.id), review.geometry);
    return !source || source.shape !== item.shape || source.width !== item.width || source.depth !== item.depth || !sameOutline(source.outline, item.outline);
  });
  if (remaining) return `Review the photo footprint or confirm the width and depth of ${remaining.name}, then update the editable layout before requesting a suggestion.`;
  const fixed = items.filter(item => staysInSuggestion(inventory.get(item.id)));
  for (const item of fixed) {
    const entry = inventory.get(item.id);
    if (entry.fixed && (anchorProblem(entry, room) || !atAnchor(item, entry.anchor))) return `Update the fixed starting position of ${item.name}.`;
  }
  const conflicts = checkRoomLayout(fixed, room, review.geometry.door);
  if (conflicts.length) return `Review fixed furniture before planning. ${conflicts[0]}`;
  if (fixed.length === items.length) return 'All furniture is fixed. Release a piece to explore another layout.';
  return '';
}
// The planner can change a pose and reference another inventory item as its target.
// Identity, physical sizes, names, colors, room and doorway are immutable.
export function proposedItems(draft, placements) {
  const problem = planningProblem(draft); if (problem) throw new Error(problem);
  if (!Array.isArray(placements) || placements.length !== draft.items.length ||
      new Set(placements.map(item => item.id)).size !== placements.length) throw new Error('The suggestion must retain every furniture item exactly once.');
  return draft.items.map(item => {
    const placement = placements.find(other => other.id === item.id);
    if (!placement || !['x', 'y'].every(key => Number.isFinite(placement[key]) && placement[key] >= 0 && placement[key] <= 20) || !validAngle(placement.angle)) throw new Error('The suggestion contains invalid furniture positions.');
    const fixed=staysInSuggestion(draft.review.inventory.find(entry=>entry.id===item.id));
    const target=placement.faceTargetId;
    if (target && (target===item.id || !draft.items.some(other=>other.id===target))) throw new Error('The facing target must be another piece in this room.');
    const {faceTargetId:previous,...original}=item;
    const facingTarget=fixed ? previous : target;
    return {...original, ...(facingTarget ? {faceTargetId:facingTarget} : {}), x: round(placement.x), y: round(placement.y), angle: !fixed && item.facing != null ? item.angle : placement.angle};
  });
}
export function validateSuggestion(draft, placements) {
  const items = proposedItems(draft, placements);
  for (const entry of draft.review.inventory.filter(staysInSuggestion)) {
    const held = entry.fixed ? entry.anchor : draft.items.find(item => item.id === entry.id);
    if (!atAnchor(items.find(item => item.id === entry.id), held)) throw new Error(`The suggestion moved fixed furniture: ${entry.name}.`);
  }
  const warnings = checkRoomLayout(items, draft.room, draft.review.geometry.door);
  if (warnings.length) throw new Error('The suggestion has overlaps, boundary conflicts or blocked doorway clearance. Keep your current layout and try again.');
  return items;
}
