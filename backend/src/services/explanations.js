import {z} from 'zod';
import {identifier} from '../schemas.js';
import {ApiError} from '../errors.js';

const text = maximum => z.string().trim().min(1).max(maximum);
const lines = z.array(text(600)).max(12);
export const explanationSchema = z.strictObject({
  summary: text(1000),
  changes: z.array(z.strictObject({itemId: identifier, reason: text(600), requirementIds: z.array(identifier).min(1).max(4)})).min(1).max(20),
  steps: lines.min(1), tradeoffs: lines,
  // The server resolves these to the user's actual reviewed statements.
  unmetRequirementIds: z.array(identifier).max(12),
});

export function linkedExplanation(details, requirements, items) {
  const sources = new Map(requirements.map(entry => [entry.id, entry]));
  const ids = items.map(item => item.id), explanations = new Map(details.changes.map(change => [change.itemId, change]));
  const validReferences = references => new Set(references).size === references.length && references.every(id => sources.has(id));
  if (details.changes.length !== items.length || explanations.size !== items.length || details.changes.some(change => !ids.includes(change.itemId) || !validReferences(change.requirementIds)) ||
      !validReferences(details.unmetRequirementIds)) {
    throw new ApiError(502, 'INVALID_EXPLANATION_RESPONSE', 'The explanation could not be linked to your reviewed requirements. Your layout is unchanged; try again.');
  }
  const used = new Set([...details.changes.flatMap(change => change.requirementIds), ...details.unmetRequirementIds]);
  return {summary: details.summary, steps: details.steps, tradeoffs: details.tradeoffs,
    changes: ids.map(id => explanations.get(id)),
    requirements: requirements.filter(entry => used.has(entry.id)),
    unmetGoals: details.unmetRequirementIds.map(id => sources.get(id).statement)};
}
