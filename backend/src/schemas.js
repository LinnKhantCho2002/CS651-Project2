import {anchorProblem, atAnchor} from '../../shared/starting-position.js';
import {z} from 'zod';
import {furnitureStyles} from '../../shared/furniture-appearance.js';
import {ApiError} from './errors.js';
import {hasValidExplanationLinks} from '../../shared/explanation-links.js';
import {MAX_OUTLINE_POINTS, validOutline, validItemShape, validWindows} from '../../shared/layout-geometry.js';
// Shared bounded DTOs reject unknown fields before persistence or inference.
const text = (max = 1000) => z.string().max(max);
export const identifier = z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/);
const sourceId = z.string().min(1).max(512);
const photoViews = z.array(z.strictObject({id:sourceId, wall:z.enum(['top','right','bottom','left'])})).max(12)
  .refine(views => new Set(views.map(view => view.id)).size === views.length);
const lines = z.array(text()).max(30);
const unit = z.number().min(0).max(1);
const outline = z.array(z.strictObject({x: unit, y: unit})).min(3).max(MAX_OUTLINE_POINTS);
const placement = z.strictObject({x: unit, y: unit, width: z.number().positive().max(1), depth: z.number().positive().max(1), angle: z.union([z.literal(0), z.literal(90)]), outline: outline.nullable().optional()})
  .refine(value => value.x + value.width <= 1.000001 && value.y + value.depth <= 1.000001);
const shape = z.enum(['round', 'rectangle']);
const spanFields = {width:z.number().positive().max(1), depth:z.number().positive().max(1)};
const sizeEstimate = z.strictObject({...spanFields,sourcePhotoIds:z.array(sourceId).min(2).max(3)});
const side=z.enum(['top','right','bottom','left']);
const photoFront=z.strictObject({direction:side,cue:z.string().trim().min(1).max(240),sourcePhotoIds:z.array(sourceId).min(1).max(3)});
const observedItem = z.strictObject({id: identifier, name: text(120), installed:z.boolean().optional(), photoFront:photoFront.optional(), sizeEstimate:sizeEstimate.optional(), shape: shape.optional(), observation: text(), sourcePhotoIds: z.array(sourceId).max(12), uncertainty: text(), placement: placement.nullable().optional()});
// Model observations and user measurements have distinct validation boundaries.
export const inventorySchema = z.array(observedItem).max(100);
const reviewedInventory = z.array(observedItem.extend({
  allowRelocation:z.literal(true).optional(),
  anchor: z.strictObject({x:z.number().min(0).max(20), y:z.number().min(0).max(20), angle:z.union([z.literal(0),z.literal(90)]), source:z.enum(['measured','placed'])}).optional(),
  fixed: z.literal(true).optional(),
  customFootprint: z.strictObject({outline: outline.refine(validOutline), width:z.number().positive().max(20), depth:z.number().positive().max(20)}).optional(),
  measuredAxes: z.strictObject({width:z.number().positive().max(20).optional(),depth:z.number().positive().max(20).optional()}).optional(),
  diameter: z.number().positive().max(20).optional(), dimensions: z.strictObject({width: z.number().positive().max(20), depth: z.number().positive().max(20), confirmed: z.boolean()}).optional()})
  .refine(item => !item.photoFront || item.photoFront.sourcePhotoIds.every(id=>item.sourcePhotoIds.includes(id)))
  .refine(item => !item.sizeEstimate || (new Set(item.sizeEstimate.sourcePhotoIds).size === item.sizeEstimate.sourcePhotoIds.length &&
    item.sizeEstimate.sourcePhotoIds.every(id => item.sourcePhotoIds.includes(id))))
  .refine(item => item.placement?.outline === undefined || validOutline(item.placement.outline))).max(100);
export const photoSchema = z.strictObject({furniture: inventorySchema, uncertainties: lines});
// Per-view evidence is reduced on the server before creating a saved estimate.
export const photoEvidenceSchema = photoSchema.extend({furniture:z.array(observedItem.omit({sizeEstimate:true,photoFront:true}).extend({
  frontViews:z.array(z.strictObject({photoId:sourceId,direction:side,cue:z.string().trim().min(1).max(240)})).max(3).optional(),
  viewSpans:z.array(z.strictObject({photoId:sourceId,...spanFields})).max(3).optional()
})).max(100)});
export const audioSchema = z.strictObject({transcript: text(12000), goals: lines, retain: lines, changes: lines, priorities: lines, measurements: lines});
const dimension = z.number().min(.2).max(20);
const distance = z.number().min(0).max(20);
const wallWindow = z.strictObject({wall:z.enum(['top','right','bottom','left']), offset:distance, length:z.number().positive().max(20)});
const geometry = z.strictObject({scaleMode: z.literal('estimated').optional(), windows:z.array(wallWindow).max(12).optional(), width: dimension, depth: dimension, confirmed: z.boolean(), door: z.strictObject({x: distance, y: distance, width: z.number().positive().max(20), depth: z.number().positive().max(20), confirmed: z.boolean()})});
const room = z.strictObject({width: dimension, depth: dimension});
const layoutItems = z.array(z.strictObject({id: identifier, name: text(120), x: distance, y: distance,
  width: z.number().positive().max(20), depth: z.number().positive().max(20), angle: z.number().int().min(0).max(359),
  facing:z.union([side,z.number().int().min(0).max(359)]).optional(), photoFacing:side.optional(), faceTargetId:identifier.optional(),
  height: z.number().min(.01).max(20).optional(), furnitureStyle:z.enum(Object.keys(furnitureStyles)).optional(),
  color: z.string().regex(/^#[0-9a-f]{6}$/i), shape: shape.optional(), outline: outline.refine(validOutline).optional()}).refine(validItemShape)).min(1).max(100);
const layout = z.strictObject({source: z.literal('photo-estimate'), analysisId: identifier,
  door: z.strictObject({x: distance, y: distance, width: z.number().positive().max(20), depth: z.number().positive().max(20)}),
  startingRoom: room, startingItems: layoutItems, photoPlacementCount: z.number().int().min(0).max(100), estimatedSizeCount: z.number().int().min(0).max(100),
  // Recomputed by the browser on load, not used for authorization or provenance.
  reviewSignature: text(120000).optional(),
});
export const projectSchema = z.strictObject({
  name: z.string().trim().min(1).max(80), room, items: layoutItems,
  review: z.strictObject({analysisId: identifier, inventory: reviewedInventory, photoViews:photoViews.optional(), audio: audioSchema, geometry}).nullable(),
  layout: layout.optional(),
  recommendationId: identifier.optional(),
}).superRefine((value, ctx) => {
  if (value.recommendationId && !value.review) ctx.addIssue({code: 'custom', message: 'A suggestion must reference its reviewed analysis'});
  if (value.review) {
    const {geometry, audio, inventory} = value.review, door = geometry.door;
    for (const entry of inventory.filter(entry => entry.anchor || entry.fixed)) {
      const item = value.items.find(item => item.id === entry.id);
      const start = value.layout?.startingItems.find(item => item.id === entry.id);
      if (anchorProblem(entry, geometry) || !atAnchor(start, entry.anchor) || (entry.fixed && !atAnchor(item, entry.anchor)))
        ctx.addIssue({code:'custom', message:'Starting positions and fixed fixtures must match the reviewed room'});
    }
    if (!validWindows(geometry.windows, geometry) || (geometry.scaleMode !== 'estimated' && (!geometry.confirmed || !door.confirmed)) || door.x + door.width > geometry.width + 1e-9 || door.y + door.depth > geometry.depth + 1e-9 || inventory.some(item => !item.name.trim())) ctx.addIssue({code: 'custom', message: 'Review and confirm room information before saving'});
  }
  for (const items of [value.items, value.review?.inventory || []]) {
    if (new Set(items.map(item => item.id)).size !== items.length) ctx.addIssue({code: 'custom', message: 'Duplicate identifiers'});
  }
  if (value.layout) {
    const {layout, review, items} = value, door = layout.door;
    const sameIds = (left, right) => left.length === right.length && new Set(left.map(item => item.id)).size === left.length && left.every(item => right.some(other => other.id === item.id));
    if (!review || layout.analysisId !== review.analysisId || !sameIds(layout.startingItems, items) || !sameIds(review.inventory, items) ||
        layout.startingRoom.width !== review.geometry.width || layout.startingRoom.depth !== review.geometry.depth ||
        ['x', 'y', 'width', 'depth'].some(key => layout.door[key] !== review.geometry.door[key]) ||
        layout.photoPlacementCount > items.length || layout.estimatedSizeCount > items.length ||
        door.x + door.width > layout.startingRoom.width + 1e-9 || door.y + door.depth > layout.startingRoom.depth + 1e-9) ctx.addIssue({code: 'custom', message: 'Layout provenance and geometry must match the reviewed inventory'});
  }
});
const sourcePaths = z.array(z.string().min(1).max(240)).min(1).max(4);
const requirementEntry = z.strictObject({id: identifier, statement: text(1200), sourcePaths});
export const requirementAssessmentSchema = z.strictObject({goals: z.array(text(600)).max(12), priorities: z.array(text(600)).max(12), unresolved: z.array(text(600)).max(12)});
export const reviewedRequirementsSchema = z.strictObject({
  version: z.literal(1),
  status: z.enum(['ready', 'needs_resolution']),
  constraints: z.array(requirementEntry).max(133),
  mustHaves: z.array(requirementEntry).max(60),
  preferences: z.array(requirementEntry).max(160),
  conflicts: z.array(z.strictObject({id: identifier, message: text(1000), sourcePaths, resolution: z.literal('user_review_required')})).max(203),
  assessment: requirementAssessmentSchema.optional(),
}).refine(result => (result.status === 'needs_resolution') === (result.conflicts.length > 0));
export const recommendationSchema = z.strictObject({id: identifier, room, items: layoutItems,
  summary: z.string().min(1).max(1000), goals: lines,
  changes: z.array(z.strictObject({itemId: identifier, reason: text(600), requirementIds: z.array(identifier).min(1).max(4).optional()})).max(100),
  requirements: z.array(requirementEntry).min(1).max(100).optional(),
  steps: lines, tradeoffs: lines, unmetGoals: z.array(text(1200)).max(30), cautions: lines,
  model: text(120), createdAt: z.iso.datetime()}).refine(hasValidExplanationLinks);
export const planVersionSaveSchema = z.strictObject({requestId: identifier, label: z.string().trim().max(80).default(''), project: projectSchema});
export const metadataSchema = z.strictObject({photoSelection: z.strictObject({sessionId: z.string().min(1).max(512).optional(), itemIds: z.array(sourceId).min(1).max(12), views:photoViews.optional()}), goal: z.string().trim().max(1000).optional(), audio: z.strictObject({durationMs: z.number().min(1000).max(120000)}).optional()}).refine(value => new Set(value.photoSelection.itemIds).size === value.photoSelection.itemIds.length).refine(({photoSelection}) => {
  const views = photoSelection.views || [];
  return views.every(view => photoSelection.itemIds.includes(view.id));
});
export function validate(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) throw new ApiError(400, 'INVALID_INPUT', 'The room information is invalid or exceeds its limits. Check the fields and try again.');
  return result.data;
}
