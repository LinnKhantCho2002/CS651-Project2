import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readConfig} from '../src/config.js';
import {projectSchema, photoSchema, validate} from '../src/schemas.js';
import {GeminiService} from '../src/services/gemini.js';
import {ProjectStore} from '../src/services/projects.js';
import {buildRoomLayout} from '../../frontend/src/room-layout.js';

const photo = {furniture: [{id: 'desk', name: 'Desk', observation: 'Along the right wall', sourcePhotoIds: ['p1'], uncertainty: '',
  placement: {x: .6, y: .1, width: .2, depth: .4, angle: 90,
    outline: [{x: 0, y: 0}, {x: 1, y: 0}, {x: 1, y: .5}, {x: .5, y: .5}, {x: .5, y: 1}, {x: 0, y: 1}]}}], uncertainties: []};
const audio = {transcript: 'Keep my desk.', goals: ['More space'], retain: ['Desk'], changes: [], priorities: [], measurements: []};
function draft() {
  const review = {analysisId: 'analysis-one', inventory: [{...structuredClone(photo.furniture[0]), dimensions: {width: 1.6, depth: 1.2, confirmed: true}}], audio: structuredClone(audio),
    geometry: {width: 6, depth: 4, confirmed: true, door: {x: 0, y: 3, width: 1, depth: 1, confirmed: true}}};
  return {name: 'Photo room', ...buildRoomLayout(review), review};
}

test('main shared configuration enables Vertex without requiring or exposing a Gemini API key', () => {
  const config = readConfig({FIRESTORE_ENABLED: 'true', GEMINI_ENABLED: 'true', FIREBASE_PROJECT_ID: 'team-project', GOOGLE_CLOUD_LOCATION: 'global', GA4_MEASUREMENT_ID: 'G-TEAM', GA4_API_SECRET: 'server-only'});
  assert.equal(config.databaseEnabled, true); assert.equal(config.model.enabled, true);
  assert.equal(config.model.project, 'team-project'); assert.equal(config.model.location, 'global');
  assert.equal(config.ga4.measurementId, 'G-TEAM'); assert.equal('gemini' in config, false);
});
test('photo generation carries optional placement through main Gemini boundary while preserving provenance validation', async () => {
  let captured;
  const service = new GeminiService(readConfig({GEMINI_ENABLED: 'true'}), {client: {models: {generateContent: async request => {
    captured = request; return {text: JSON.stringify(photo), candidates: [{finishReason: 'STOP'}]};
  }}}});
  const result = await service.photo([{id: 'p1', bytes: Buffer.from('room-bytes'), mimeType: 'image/jpeg'}]);
  assert.deepEqual(result.furniture[0].placement, photo.furniture[0].placement);
  const placementSchema = captured.config.responseJsonSchema.properties.furniture.items.properties.placement;
  assert.ok(placementSchema.anyOf);
  assert.deepEqual(placementSchema.anyOf[0].properties.angle.anyOf.map(value => value.enum), [[0], [90]]);
  assert.equal(JSON.stringify(captured.config.responseJsonSchema).includes('\"const\"'), false);
  const invalid = structuredClone(photo); invalid.furniture[0].placement.x = .99;
  assert.equal(photoSchema.safeParse(invalid).success, false);
  const old = structuredClone(photo); delete old.furniture[0].placement;
  assert.equal(photoSchema.safeParse(old).success, true);
});
test('project DTO accepts current edits, starting estimate and measurements, and rejects mismatched or injected fields', () => {
  const body = validate(projectSchema, draft());
  assert.equal(body.layout.source, 'photo-estimate'); assert.equal(body.review.inventory[0].dimensions.confirmed, true);
  assert.deepEqual(body.layout.startingItems, body.items);
  for (const change of [d => {d.uid = 'bob';}, d => {d.layout.analysisId = 'foreign';},
    d => {d.layout.startingItems[0].id = 'other';}, d => {d.layout.door.x = 8;}, d => {d.layout.door.x = .1;}, d => {d.layout.startingRoom.width = 8;},
    d => {d.review.inventory[0].placement.width = 9;}, d => {d.review.inventory[0].dimensions.width = 0;},
    d => {d.layout.estimatedSizeCount = 99;}]) {
    const value = draft(); change(value); assert.throws(() => validate(projectSchema, value), {code: 'INVALID_INPUT'});
  }
});

import {database} from './helpers/firestore.js';

test('real project store preserves layout across reopen/update and deletes owned analysis without crossing users', async () => {
  const db = database(), config = readConfig({FIRESTORE_ENABLED: 'true'}), store = new ProjectStore(config, {db});
  await store.saveAnalysis('alice', {id: 'analysis-one', status: 'completed', photo, audio, model: 'team-model', createdAt: new Date().toISOString()});
  const created = await store.save('alice', null, validate(projectSchema, draft()));
  assert.equal(db.rows.has('users/alice/analyses/analysis-one'), false);
  assert.deepEqual(db.rows.get(`users/alice/projects/${created.id}/analyses/analysis-one`).photo, photo);
  assert.deepEqual((await store.get('alice', created.id)).layout.startingItems, created.layout.startingItems);
  assert.equal((await store.list('alice')).length, 1); assert.deepEqual(await store.list('bob'), []);
  await assert.rejects(store.get('bob', created.id), {code: 'PROJECT_NOT_FOUND'});
  await assert.rejects(store.save('bob', created.id, validate(projectSchema, draft())), {code: 'PROJECT_NOT_FOUND'});
  await assert.rejects(store.remove('bob', created.id), {code: 'PROJECT_NOT_FOUND'});
  const updatedBody = draft(); updatedBody.items[0].x = 4;
  const updated = await store.save('alice', created.id, validate(projectSchema, updatedBody));
  assert.equal(updated.items[0].x, 4); assert.equal(updated.layout.startingItems[0].x, 3.6);
  const bobBody = draft(); bobBody.review = null; delete bobBody.layout;
  const bob = await store.save('bob', null, validate(projectSchema, bobBody));
  await store.remove('alice', created.id);
  assert.equal([...db.rows.keys()].some(key => key.startsWith(`users/alice/projects/${created.id}`)), false);
  assert.equal((await store.get('bob', bob.id)).id, bob.id);
});

test('older reviewed projects save renamed and rearranged items without inventing layout metadata', async () => {
  const db = database(), store = new ProjectStore(readConfig({FIRESTORE_ENABLED: 'true'}), {db});
  const oldPhoto = structuredClone(photo); delete oldPhoto.furniture[0].placement;
  await store.saveAnalysis('alice', {id: 'old-analysis', status: 'completed', photo: oldPhoto, audio, model: 'team-model'});
  const body = draft(); delete body.layout;
  body.review.analysisId = 'old-analysis';
  for (const item of body.review.inventory) {delete item.placement; delete item.dimensions;}
  body.items[0] = {...body.items[0], x: 1.23, y: 2.1, angle: 90};
  const existing = await store.save('alice', null, validate(projectSchema, body));
  const renamed = await store.save('alice', existing.id, validate(projectSchema, {...body, name: 'Renamed old room'}));
  assert.deepEqual(renamed.items, body.items); assert.equal(Object.hasOwn(renamed, 'layout'), false);
  body.items[0] = {...body.items[0], x: 1.33, width: 1.75, angle: 0};
  await store.save('alice', existing.id, validate(projectSchema, {...body, name: renamed.name}));
  const reopened = await store.get('alice', existing.id);
  assert.deepEqual(reopened.items, body.items); assert.equal(Object.hasOwn(reopened, 'layout'), false);
  assert.deepEqual(db.rows.get(`users/alice/projects/${existing.id}/analyses/old-analysis`).photo, oldPhoto);
  await assert.rejects(store.save('bob', existing.id, validate(projectSchema, body)), {code: 'PROJECT_NOT_FOUND'});
});

test('planning source checks support owned staged and saved analyses, with persisted per-owner and global usage caps', async () => {
  const db = database(), store = new ProjectStore(readConfig({FIRESTORE_ENABLED: 'true', PLANNING_DAILY_LIMIT: '5'}), {db});
  await store.saveAnalysis('alice', {id: 'analysis-one', photo, audio});
  await store.assertPlanningSource('alice', 'analysis-one');
  await assert.rejects(store.assertPlanningSource('bob', 'analysis-one'), {code: 'ANALYSIS_NOT_FOUND'});
  const saved = await store.save('alice', null, validate(projectSchema, draft()));
  await store.assertPlanningSource('alice', 'analysis-one', saved.id);
  await assert.rejects(store.assertPlanningSource('alice', 'analysis-one'), {code: 'ANALYSIS_NOT_FOUND'});
  await assert.rejects(store.assertPlanningSource('bob', 'analysis-one', saved.id), {code: 'PROJECT_NOT_FOUND'});
  for (let i = 0; i < 3; i++) await store.reservePlan('alice');
  await assert.rejects(store.reservePlan('alice'), {code: 'PLANNING_DAILY_LIMIT'});
  await store.reservePlan('bob'); await store.reservePlan('charlie');
  await assert.rejects(store.reservePlan('another-owner'), {code: 'PLANNING_DAILY_LIMIT'});
  const quota = [...db.rows].find(([key]) => key.startsWith('planUsage/'))[1];
  assert.equal(quota.count, 5); assert.equal(Object.hasOwn(quota.users, 'alice'), false);
});


test('planning caps retain defaults and accept only bounded whole-day limits', () => {
  assert.equal(readConfig({}).planning.dailyLimit, 5);
  assert.equal(readConfig({}).planning.userDailyLimit, 3);
  for (const [raw, global, user] of [['10', 10, 10], ['999', 10, 10], ['4.9', 4, 4], ['-1', 1, 1], ['', 5, 3], ['invalid', 5, 3], ['Infinity', 5, 3], ['0', 5, 3]]) {
    const result = readConfig({PLANNING_DAILY_LIMIT: raw, PLANNING_USER_DAILY_LIMIT: raw}).planning;
    assert.equal(result.dailyLimit, global); assert.equal(result.userDailyLimit, user);
  }
});
test('raising planning caps preserves used attempts and permits ten total attempts without resetting the shared ledger', async () => {
  const db = database(); let now = Date.UTC(2026, 10, 18, 12);
  const original = new ProjectStore(readConfig({}), {db, now: () => now});
  for (let i = 0; i < 3; i++) await original.reservePlan('alice');
  await assert.rejects(original.reservePlan('alice'), {code: 'PLANNING_DAILY_LIMIT'});
  const changed = new ProjectStore(readConfig({PLANNING_DAILY_LIMIT: '10', PLANNING_USER_DAILY_LIMIT: '10'}), {db, now: () => now});
  for (let i = 3; i < 10; i++) await changed.reservePlan('alice');
  await assert.rejects(changed.reservePlan('alice'), {code: 'PLANNING_DAILY_LIMIT'});
  await assert.rejects(changed.reservePlan('bob'), {code: 'PLANNING_DAILY_LIMIT'});
  assert.equal(db.rows.get('planUsage/2026-11-18').count, 10);
  now += 24 * 60 * 60 * 1000;
  await changed.reservePlan('alice');
  assert.equal(db.rows.get('planUsage/2026-11-19').count, 1);
  assert.equal(db.rows.get('planUsage/2026-11-18').count, 10);
});
test('the configurable per-account cap does not consume attempts when it rejects a request', async () => {
  const db = database(), store = new ProjectStore(readConfig({PLANNING_DAILY_LIMIT: '10', PLANNING_USER_DAILY_LIMIT: '4'}), {db});
  for (let i = 0; i < 4; i++) await store.reservePlan('alice');
  await assert.rejects(store.reservePlan('alice'), {code: 'PLANNING_DAILY_LIMIT'});
  await store.reservePlan('bob');
  assert.equal([...db.rows.values()][0].count, 5);
});

test('an individual traced contour takes precedence over its furniture name and a conflicting primitive', async () => {
  const observed = structuredClone(photo.furniture[0]);
  observed.name = 'Round dining table';
  observed.shape = 'rectangle';
  const service = new GeminiService(readConfig({GEMINI_ENABLED:'true'}));
  service.generate = async () => ({furniture:[observed,{...observed,id:'other',shape:'round'}],uncertainties:[]});
  const result = await service.photo([{id:'p1',bytes:Buffer.from('photo'),mimeType:'image/jpeg'}]);
  for (const item of result.furniture) {
    assert.equal(item.shape,undefined);
    assert.deepEqual(item.placement.outline,observed.placement.outline);
  }
});
