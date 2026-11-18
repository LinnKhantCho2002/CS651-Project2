import assert from 'node:assert/strict';
// Fake only Firestore transport; exercise the actual ProjectStore transactions,
// owner-scoped paths, analysis transfer and recursive-deletion implementation.
export function database() {
  const rows = new Map();
  const encode = value => value instanceof Date ? {toMillis: () => value.getTime()} : Array.isArray(value) ? value.map(encode) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, encode(v)])) : value;
  const snapshot = ref => ({id: ref.id, exists: rows.has(ref.path), data: () => rows.get(ref.path)});
  const doc = path => ({path, id: path.split('/').at(-1), collection: name => collection(`${path}/${name}`),
    get: async () => snapshot(doc(path)), create: async value => {assert.equal(rows.has(path), false); rows.set(path, encode(value));},
    delete: async () => {rows.delete(path);}});
  const collection = path => ({path, doc: id => doc(`${path}/${id}`), orderBy: (field, direction = 'asc') => {
    let maximum = Infinity, anchor = null;
    const query = {limit: max => {maximum = max; return query;}, startAfter: value => {anchor = value; return query;}, get: async () => {
      let keys = [...rows.keys()].filter(key => key.startsWith(path + '/') && key.split('/').length === path.split('/').length + 1);
      keys.sort((a, b) => {const x = rows.get(a)[field], y = rows.get(b)[field]; return (x < y ? -1 : x > y ? 1 : a.localeCompare(b)) * (direction === 'desc' ? -1 : 1);});
      if (anchor) keys = keys.slice(keys.findIndex(key => key.split('/').at(-1) === anchor.id) + 1);
      return {docs: keys.slice(0, maximum).map(key => snapshot(doc(key)))};
    }}; return query;
  }});
  return {rows, collection,
    runTransaction: async action => {
      const changes = [];
      await action({get: async ref => snapshot(ref), set: (ref, value) => changes.push(() => rows.set(ref.path, encode(value))),
        create: (ref, value) => changes.push(() => {assert.equal(rows.has(ref.path), false); rows.set(ref.path, encode(value));}),
        update: (ref, value) => changes.push(() => rows.set(ref.path, {...rows.get(ref.path), ...encode(value)})), delete: ref => changes.push(() => rows.delete(ref.path))});
      changes.forEach(apply => apply());
    },
    recursiveDelete: async ref => {for (const key of [...rows.keys()]) if (key.startsWith(ref.path + '/')) rows.delete(key);},
  };
}
