import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
import {buildRoomLayout, furnitureSize, footprint, checkRoomLayout, layoutSignature, layoutProblem, validPlacement} from '../src/room-layout.js';

const entry = (patch = {}) => ({id: 'desk', name: 'Desk', observation: 'Right wall', sourcePhotoIds: ['p'], uncertainty: 'Estimated',
  placement: {x: .6, y: .1, width: .2, depth: .4, angle: 90}, ...patch});
const review = (inventory = [entry()]) => ({analysisId: 'owned-analysis', inventory,
  audio: {transcript: 'Keep my desk', goals: ['Work'], retain: [], changes: [], priorities: [], measurements: []},
  geometry: {width: 6, depth: 4, confirmed: true, door: {x: 0, y: 3, width: 1, depth: 1, confirmed: true}}});

test('normalized photo footprints scale to a non-square room and rotation is applied exactly once', () => {
  const source = review();
  const result = buildRoomLayout(source), item = result.items[0];
  assert.deepEqual(result.room, {width: 6, depth: 4});
  assert.equal(item.x, 3.6); assert.equal(item.y, .4);
  assert.equal(item.width, 1.6); assert.equal(item.depth, 1.2);
  assert.deepEqual(footprint(item), {width: 1.2, depth: 1.6});
  assert.equal(item.angle, 90); assert.equal(result.layout.photoPlacementCount, 1);
  assert.deepEqual(checkRoomLayout(result.items, result.room, result.layout.door), []);
});
test('measured sizes override photo estimates, and oversized pieces remain visible as conflicts without shrinking', () => {
  const source = review([entry({dimensions: {width: 9, depth: .8, confirmed: true}})]);
  const result = buildRoomLayout(source);
  assert.equal(result.items[0].width, 9); assert.equal(result.layout.estimatedSizeCount, 0);
  assert.ok(checkRoomLayout(result.items, result.room, result.layout.door).some(note => note.includes('beyond the room')));
});
test('room changes rescale unmeasured estimates while measured dimensions remain unchanged', () => {
  const item = entry(), source = review();
  assert.equal(furnitureSize(item, source.geometry).width, 1.6);
  assert.equal(furnitureSize(item, {...source.geometry, depth: 8}).width, 3.2);
  assert.equal(furnitureSize({...item, dimensions: {width: 2, depth: 1, confirmed: true}}, {...source.geometry, depth: 8}).width, 2);
});
test('old/uncertain analyses and manually added items get explicit fallback footprints without sample furniture', () => {
  const source = review([entry({placement: null}), entry({id: 'couch', name: 'Sofa', placement: null})]);
  const result = buildRoomLayout(source);
  assert.deepEqual(result.items.map(i => i.id), ['desk', 'couch']);
  assert.equal(result.layout.photoPlacementCount, 0);
  assert.equal(result.layout.estimatedSizeCount, 2);
  assert.equal(checkRoomLayout(result.items, result.room, result.layout.door).length, 0);
});
test('bounds, rotated overlap, and a user-positioned doorway are checked deterministically', () => {
  const room = {width: 6, depth: 4}, door = {x: 5, y: 3, width: 1, depth: 1};
  const items = [{id: 'a', name: 'Desk', x: 5, y: 3, width: 2, depth: .8, angle: 90},
    {id: 'b', name: 'Chair', x: 5.2, y: 3.2, width: .5, depth: .5, angle: 0}];
  const warnings = checkRoomLayout(items, room, door);
  assert.ok(warnings.some(w => w.includes('overlaps chair')));
  assert.ok(warnings.some(w => w.includes('beyond the room')));
  assert.ok(warnings.some(w => w.includes('confirmed doorway')));
});
test('build requires valid confirmed room/door geometry and a named inventory', () => {
  for (const change of [r => {r.geometry.confirmed = false;}, r => {r.geometry.door.confirmed = false;},
    r => {r.geometry.width = 0;}, r => {r.geometry.door.x = 9;}, r => {r.inventory = [];},
    r => {r.inventory[0].name = '';}, r => {r.inventory[0].dimensions = {width: NaN, depth: 1};}]) {
    const source = review(); change(source);
    assert.ok(layoutProblem(source)); assert.throws(() => buildRoomLayout(source));
  }
});
test('starting layout and analysis inputs are independent snapshots for comparison and reset', () => {
  const source = review(), before = structuredClone(source), result = buildRoomLayout(source);
  result.items[0].x = 0; result.room.width = 8;
  assert.equal(result.layout.startingItems[0].x, 3.6);
  assert.equal(result.layout.startingRoom.width, 6);
  assert.deepEqual(source, before);
  const signature = layoutSignature(source); source.audio.transcript = 'Corrected words';
  assert.equal(layoutSignature(source), signature);
  source.inventory[0].name = 'Standing desk'; assert.notEqual(layoutSignature(source), signature);
});
test('starting layout signature changes when the analysis changes', () => {
  const source = review();
  assert.notEqual(layoutSignature(source), layoutSignature({...source, analysisId: 'different-analysis'}));
});
test('placement validation rejects non-finite geometry, overflow, zero-size and unsupported rotations', () => {
  for (const patch of [{x: NaN}, {width: 0}, {x: .9, width: .2}, {angle: 45}, {depth: -1}]) assert.ok(!validPlacement({...entry().placement, ...patch}));
});

// Exercise the actual API boundary in an isolated bundle, without Firebase or a
// browser login. Only the auth transport is substituted; parsing stays unchanged.
const bundle = await build({entryPoints: [fileURLToPath(new URL('../src/workspace-api.js', import.meta.url))],
  bundle: true, write: false, platform: 'node', format: 'esm', plugins: [{name: 'isolated-api-auth', setup(builder) {
    builder.onResolve({filter: /^\.\/auth\.jsx$/}, () => ({path: 'auth', namespace: 'fixture'}));
    builder.onLoad({filter: /.*/, namespace: 'fixture'}, () => ({contents: 'export async function apiRequest(){throw new Error("No transport in parser tests")}', loader: 'js'}));
  }}]});
const {readProject, readAnalysis} = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
test('API parsing preserves placements, measured sizes, starting layout, and doorway through project round trip', () => {
  const source = review([entry({dimensions: {width: 2, depth: .7, confirmed: true}})]);
  const result = buildRoomLayout(source), project = readProject({id: 'p', name: 'My room', ...result, review: source});
  assert.deepEqual(project.items, result.items); assert.deepEqual(project.layout.startingItems, result.layout.startingItems);
  assert.deepEqual(project.layout.door, result.layout.door);
  assert.deepEqual(project.review.inventory[0].placement, source.inventory[0].placement);
  assert.deepEqual(project.review.inventory[0].dimensions, source.inventory[0].dimensions);
  const analysis = readAnalysis({id: 'a', status: 'completed', photo: {furniture: [entry()], uncertainties: []}, audio: source.audio});
  assert.deepEqual(analysis.photo.furniture[0].placement, entry().placement);
});
test('API boundary rejects corrupt placement and mismatched starting inventory', () => {
  const source = review(), result = buildRoomLayout(source);
  assert.throws(() => readAnalysis({id: 'a', status: 'completed', photo: {furniture: [entry({placement: {...entry().placement, x: .99}})], uncertainties: []}, audio: source.audio}));
  const project = {id: 'p', name: 'Room', ...result, review: source}; project.layout.startingItems[0].id = 'wrong-id';
  assert.throws(() => readProject(project));
});
