import Ajv from 'ajv';
import {ApiError} from '../errors.js';

const text = {type: 'string', maxLength: 4000};
const strings = {type: 'array', maxItems: 100, items: text};
const object = properties => ({type: 'object', properties, required: Object.keys(properties), additionalProperties: false});
const placementSchema = {...object({x: {type: 'number', minimum: 0, maximum: 1}, y: {type: 'number', minimum: 0, maximum: 1},
  width: {type: 'number', exclusiveMinimum: 0, maximum: 1}, depth: {type: 'number', exclusiveMinimum: 0, maximum: 1}, angle: {type: 'integer', enum: [0, 90]}}), type: ['object', 'null']};
const furnitureSchema = object({
  id: {type: 'string', minLength: 1, maxLength: 100}, name: {...text, minLength: 1},
  observation: text, sourcePhotoIds: {...strings, minItems: 1}, uncertainty: text, placement: placementSchema,
});
// Older analyses remain readable, but all new generation requests ask for placement.
furnitureSchema.required = furnitureSchema.required.filter(key => key !== 'placement');
export const analysisSchema = object({
  photo: object({furniture: {type: 'array', maxItems: 100, items: furnitureSchema}, uncertainties: strings}),
  audio: object({transcript: text, goals: strings, retain: strings, changes: strings, priorities: strings, measurements: strings}),
});

// Generation uses a compact schema. Large bounded strings/arrays can make the
// provider's constrained decoder reject a request. Keep all strict bounds and
// additional-property checks in the independent server validator below.
function generationShape(schema) {
  return {type: schema.type,
    ...(schema.properties ? {properties: Object.fromEntries(Object.entries(schema.properties).map(([key, value]) => [key, generationShape(value)])), required: Object.keys(schema.properties)} : {}),
    ...(schema.items ? {items: generationShape(schema.items)} : {}),
    ...(schema.enum ? {enum: schema.enum} : {}),
  };
}
export const geminiAnalysisSchema = generationShape(analysisSchema);
const validate = new Ajv({allErrors: false}).compile(analysisSchema);

// A schema alone cannot enforce source ownership or unique furniture identifiers.
export function readModelAnalysis(raw, photoIds) {
  let value;
  try {value = JSON.parse(raw);} catch {throw invalid();}
  if (!validate(value)) throw invalid();
  const ids = new Set();
  for (const item of value.photo.furniture) {
    if (ids.has(item.id) || new Set(item.sourcePhotoIds).size !== item.sourcePhotoIds.length ||
        item.sourcePhotoIds.some(id => !photoIds.includes(id))) throw invalid();
    ids.add(item.id);
    if (item.placement && (item.placement.x + item.placement.width > 1.000001 || item.placement.y + item.placement.depth > 1.000001)) throw invalid();
  }
  return value;
}
const invalid = () => new ApiError(502, 'INVALID_ANALYSIS', 'Gemini returned incomplete room information. Try again.');
