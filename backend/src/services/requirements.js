// Source paths reference the saved review directly, including any blank lines.
export function reviewedRequirements(review) {
  const constraints = [], mustHaves = [], preferences = [], conflicts = [];
  const entry = (list, id, statement, ...sourcePaths) => list.push({id, statement, sourcePaths});
  const conflict = (id, message, ...sourcePaths) => conflicts.push({id, message, sourcePaths, resolution: 'user_review_required'});
  const finish = () => ({version: 1, status: conflicts.length ? 'needs_resolution' : 'ready', constraints, mustHaves, preferences, conflicts});
  if (!review) {
    conflict('missing-review', 'Review the room analysis before generating requirements.', 'review');
    return finish();
  }
  const {geometry, inventory, audio} = review;
  if (geometry.scaleMode === 'estimated' && (!geometry.confirmed || !geometry.door.confirmed))
    entry(constraints, 'estimated-scale', 'Use the draft dimensions for planning. Verify real sizes and doorway clearance before moving furniture.', 'review.geometry');
  if (geometry.scaleMode !== 'estimated' && !geometry.confirmed) conflict('room-unconfirmed', 'Confirm the room measurements.', 'review.geometry');
  if (geometry.scaleMode !== 'estimated' && !geometry.door.confirmed) conflict('door-unconfirmed', 'Confirm the doorway clearance.', 'review.geometry.door');
  if (geometry.confirmed) {
    entry(constraints, 'room-width', `Room width is ${geometry.width} m.`, 'review.geometry.width');
    entry(constraints, 'room-depth', `Room depth is ${geometry.depth} m.`, 'review.geometry.depth');
  }
  if (geometry.door.confirmed) entry(constraints, 'door-clearance', 'Keep the confirmed doorway clear.', 'review.geometry.door');

  const normalize = value => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const retain = new Map(), remove = new Map();
  function identify(value) {
    const text = ` ${normalize(value)} `;
    const candidates = inventory.map(item => ({item, name: normalize(item.name)}))
      .filter(({name}) => name && text.includes(` ${name} `));
    const mostSpecific = candidates.filter(candidate => !candidates.some(other => other.name !== candidate.name && ` ${other.name} `.includes(` ${candidate.name} `)));
    return mostSpecific.length === 1 ? mostSpecific[0].item : null;
  }

  const inputs = [
    ['goals', mustHaves, ''], ['retain', mustHaves, 'Retain: '],
    ['changes', preferences, 'Requested change: '], ['priorities', preferences, 'Prioritize: '],
    ['measurements', constraints, 'Confirm spoken measurement before use: '],
  ];
  for (const [key, list, prefix] of inputs) {
    audio[key].forEach((line, index) => {
      const value = line.trim();
      if (!value) return;
      const path = `review.audio.${key}[${index}]`;
      entry(list, `${key}-${index}`, prefix + value, path);
      if (key === 'retain') {
        const item = identify(value);
        if (item && !retain.has(item.id)) retain.set(item.id, path);
      }
      const removal = key === 'changes' && value.match(/^(?:please\s+)?(?:remove|discard|replace|get rid of)\s+(.+)/i);
      if (removal) {
        const item = identify(removal[1]);
        if (item && !remove.has(item.id)) remove.set(item.id, path);
      }
    });
  }
  if (!audio.goals.some(line => line.trim())) conflict('missing-goal', 'Add a reviewed room goal.', 'review.audio.goals');

  inventory.forEach((item, index) => {
    const source = `review.inventory[${index}]`;
    if (item.observation.trim()) entry(preferences, `observation-${index}`, `${item.name}: ${item.observation}`, `${source}.name`, `${source}.observation`);
    if (retain.has(item.id) && remove.has(item.id)) conflict(`keep-remove-${index}`, `The brief asks to keep and remove ${item.name}. Confirm which you want.`, retain.get(item.id), remove.get(item.id));
    const size = item.dimensions;
    if (!size?.confirmed) return;
    entry(constraints, `furniture-size-${index}`, `${item.name} measures ${size.width} m by ${size.depth} m.`, `${source}.dimensions`);
    const fits = (width, depth) => width <= geometry.width && depth <= geometry.depth;
    if (geometry.confirmed && !fits(size.width, size.depth) && !fits(size.depth, size.width)) {
      conflict(`furniture-fit-${index}`, `${item.name} exceeds the confirmed room dimensions in both supported orientations.`, `${source}.dimensions`, 'review.geometry');
    }
  });
  return finish();
}
