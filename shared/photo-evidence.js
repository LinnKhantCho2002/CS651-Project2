// Spans are fractions of the same room axes in every image. A source may
// contribute only once. Two agreeing views must also form a strict majority.
export function corroboratedSize(item, views = []) {
  if (views.length < 2 || views.length > 3 || new Set(views.map(view => view.photoId)).size !== views.length ||
      views.some(view => !item.sourcePhotoIds.includes(view.photoId))) return null;
  const agree = (a,b) => Math.min(a,b) >= .8 * Math.max(a,b);
  const pairs = views.flatMap((a,index) => views.slice(index + 1)
    .filter(b => agree(a.width,b.width) && agree(a.depth,b.depth)).map(b => [a,b]));
  // In a chain A~B~C with disagreeing ends neither pair has stronger support.
  if (!pairs.length || pairs.length === 2) return null;
  const group = pairs.length === 3 ? views : pairs[0];
  const median = axis => {
    const values = group.map(view => view[axis]).sort((a,b) => a-b);
    return values.length === 3 ? values[1] : (values[0]+values[1])/2;
  };
  return {width:median('width'),depth:median('depth'),sourcePhotoIds:group.map(view => view.photoId)};
}

// Legacy analyses have prose only. Match a description of this fixture itself
// and stop before relational clauses such as "next to a built-in wardrobe".
export function detectedFixture(entry) {
  if (!entry?.sourcePhotoIds?.length || (!entry.placement && !entry.anchor)) return false;
  if (entry.installed !== undefined) return entry.installed;
  const subject = (entry.observation || '').split(/[.,;:]|\b(?:with|by|next to|beside|against|near|behind|above|below|flanked|under|in front of)\b/i)[0];
  const kind = entry.name.match(/\b(cabinet|wardrobe|bookcase|desk|shelf|bench|counter|bed)\b/i)?.[0];
  return !!kind && /\bbuilt[- ]in\b/i.test(subject) && new RegExp('\\b'+kind+'\\b','i').test(subject)
    && !/\b(?:not|possibly|maybe|resembles|looks|appears|freestanding|unclear|like)\b/i.test(subject);
}

export function staysInSuggestion(entry) {
  return entry?.fixed || (detectedFixture(entry) && !entry.allowRelocation);
}
