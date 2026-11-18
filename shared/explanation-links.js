// A reference proves where a requirement came from, not that model prose is true.
// Old saved suggestions have neither field and remain readable.
export function hasValidExplanationLinks(plan) {
  const changes = plan?.changes;
  if (!Array.isArray(changes)) return false;
  if (plan.requirements === undefined) return changes.every(change => change && change.requirementIds === undefined);
  const requirements = plan.requirements;
  const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
  if (!Array.isArray(requirements) || !requirements.length || requirements.length > 100 ||
      requirements.some(entry => !entry || !id(entry.id) || typeof entry.statement !== 'string' || !entry.statement.trim() || entry.statement.length > 1200 ||
        !Array.isArray(entry.sourcePaths) || !entry.sourcePaths.length || entry.sourcePaths.length > 4 ||
        entry.sourcePaths.some(path => typeof path !== 'string' || !path.length || path.length > 240))) return false;
  const known = new Set(requirements.map(entry => entry.id));
  if (known.size !== requirements.length) return false;
  return changes.every(change => change && Array.isArray(change.requirementIds) && change.requirementIds.length > 0 && change.requirementIds.length <= 4 &&
    new Set(change.requirementIds).size === change.requirementIds.length && change.requirementIds.every(key => known.has(key)));
}

export function copyExplanationRequirements(plan) {
  return plan.requirements === undefined ? {} : {requirements: plan.requirements.map(({id, statement, sourcePaths}) => ({id, statement, sourcePaths: [...sourcePaths]}))};
}
