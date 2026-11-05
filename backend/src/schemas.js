import {z} from 'zod';
import {ApiError} from './errors.js';
// Shared bounded DTOs reject unknown fields before persistence or inference.
const text = (max = 1000) => z.string().max(max);
export const identifier = z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/);
const sourceId = z.string().min(1).max(512);
const lines = z.array(text()).max(30);
export const inventorySchema = z.array(z.strictObject({id: identifier, name: text(120), observation: text(), sourcePhotoIds: z.array(sourceId).max(12), uncertainty: text()})).max(100);
export const photoSchema = z.strictObject({furniture: inventorySchema, uncertainties: lines});
export const audioSchema = z.strictObject({transcript: text(12000), goals: lines, retain: lines, changes: lines, priorities: lines, measurements: lines});
const dimension = z.number().min(.2).max(20);
const distance = z.number().min(0).max(20);
const geometry = z.strictObject({width: dimension, depth: dimension, confirmed: z.boolean(), door: z.strictObject({x: distance, y: distance, width: z.number().positive().max(20), depth: z.number().positive().max(20), confirmed: z.boolean()})});
export const projectSchema = z.strictObject({
  name: z.string().trim().min(1).max(80), room: z.strictObject({width: dimension, depth: dimension}),
  items: z.array(z.strictObject({id: identifier, name: text(120), x: distance, y: distance, width: z.number().positive().max(20), depth: z.number().positive().max(20), angle: z.union([z.literal(0), z.literal(90)]), color: z.string().regex(/^#[0-9a-f]{6}$/i)})).min(1).max(100),
  review: z.strictObject({analysisId: identifier, inventory: inventorySchema, audio: audioSchema, geometry}).nullable(),
}).superRefine((value, ctx) => {
  if (value.review) {
    const {geometry, audio, inventory} = value.review, door = geometry.door;
    if (!geometry.confirmed || !door.confirmed || door.x + door.width > geometry.width + 1e-9 || door.y + door.depth > geometry.depth + 1e-9 || !audio.goals.some(goal => goal.trim()) || inventory.some(item => !item.name.trim())) ctx.addIssue({code: 'custom', message: 'Review and confirm room information before saving'});
  }
  for (const items of [value.items, value.review?.inventory || []]) {
    if (new Set(items.map(item => item.id)).size !== items.length) ctx.addIssue({code: 'custom', message: 'Duplicate identifiers'});
  }
});
export const metadataSchema = z.strictObject({photoSelection: z.strictObject({sessionId: z.string().min(1).max(512), itemIds: z.array(sourceId).min(1).max(12)}), audio: z.strictObject({durationMs: z.number().min(1000).max(120000)})}).refine(value => new Set(value.photoSelection.itemIds).size === value.photoSelection.itemIds.length);
export function validate(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) throw new ApiError(400, 'INVALID_INPUT', 'The room information is invalid or exceeds its limits. Check the fields and try again.');
  return result.data;
}
