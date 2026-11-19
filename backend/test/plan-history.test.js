import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {ProjectStore} from '../src/services/projects.js';
import {createApp} from '../src/app.js';
import {readConfig} from '../src/config.js';
import {projectSchema, validate} from '../src/schemas.js';
import {database} from './helpers/firestore.js';

const draft = () => ({name: 'My room', room: {width: 6, depth: 4}, items: [{id: 'desk', name: 'Desk', x: 2, y: 1, width: 1.4, depth: .7, angle: 0, color: '#abcdef'}], review: null});
const reviewed = () => ({...draft(), review: {analysisId: 'analysis-one', inventory: [{id: 'desk', name: 'Desk', observation: '', sourcePhotoIds: ['p1'], uncertainty: ''}],
  audio: {transcript: 'Work here', goals: ['Space to work'], retain: [], changes: [], priorities: [], measurements: []},
  geometry: {width: 6, depth: 4, confirmed: true, door: {x: 0, y: 3, width: 1, depth: 1, confirmed: true}}}});
const plan = body => ({id: 'recommendation-one', room: body.room, items: body.items.map(item => ({...item, x: 3})), summary: 'More working space.', goals: ['Space to work'], changes: [{itemId: 'desk', reason: 'Clear the doorway.', requirementIds: ['goals-0']}], requirements: [{id: 'goals-0', statement: body.review.audio.goals[0], sourcePaths: ['review.audio.goals[0]']}],
  steps: ['Move desk.'], tradeoffs: [], unmetGoals: [], cautions: ['Check real clearances.'], model: 'test-model', createdAt: new Date().toISOString()});
const fixture = () => {const db = database(); let time = Date.now(); return {db, store: new ProjectStore(readConfig({}), {db, now: () => time}), advance: () => {time += 25 * 60 * 60 * 1000;}};};
const save = (store, pid, body, requestId, label = '') => store.savePlanVersion('alice', pid, {requestId, label, project: validate(projectSchema, body)});

test('versions preserve immutable snapshots, stable sequencing, legacy layouts and idempotent retries', async () => {
  const {store} = fixture(), body = draft(), project = await store.save('alice', null, body);
  const one = await save(store, project.id, body, 'save-one', 'First layout');
  body.items[0].x = 4;
  await save(store, project.id, body, 'save-two');
  const retry = await save(store, project.id, draft(), 'save-one', 'First layout');
  assert.equal(retry.version.number, 1); assert.equal(retry.project.items[0].x, 4);
  assert.deepEqual(await store.getPlanVersion('alice', project.id, 'save-one'), one.version);
  await assert.rejects(save(store, project.id, body, 'save-one', 'First layout'), {code: 'PLAN_VERSION_CONFLICT'});
  await store.save('alice', project.id, {...body, name: 'Renamed'});
  const three = await save(store, project.id, {...body, name: 'Old snapshot name'}, 'save-three');
  assert.equal(three.version.number, 3); assert.equal(three.project.name, 'Renamed');
  assert.equal(three.version.source, 'manual'); assert.equal(three.version.validation.doorwayChecked, false);
  assert.equal(Object.hasOwn(three.version, 'requestFingerprint'), false);
  assert.deepEqual((await store.listPlanVersions('alice', project.id)).plans.map(p => p.number), [3, 2, 1]);
});

test('server receipts preserve AI explanations after expiry, identify later edits and prevent forged provenance', async () => {
  const {store, db, advance} = fixture(), body = reviewed();
  await store.saveAnalysis('alice', {id: body.review.analysisId, photo: {furniture: []}, audio: body.review.audio});
  const project = await store.save('alice', null, body), suggestion = plan(body);
  await store.stagePlan('alice', body, suggestion, project.id);
  const applied = {...body, items: suggestion.items, recommendationId: suggestion.id};
  const one = await save(store, project.id, applied, 'save-one');
  assert.equal(one.firstRecommendationVersion, true); assert.equal(one.version.editedSinceSuggestion, false);
  assert.deepEqual(one.version.recommendation, suggestion);
  assert.equal(db.rows.has(`users/alice/planningDrafts/${suggestion.id}`), false);
  const changedReview = structuredClone(applied); changedReview.review.inventory[0].observation = 'Corrected placement observation';
  const changed = await save(store, project.id, changedReview, 'changed-review');
  assert.equal(changed.version.editedSinceSuggestion, true);
  assert.deepEqual(changed.version.recommendation, suggestion);
  advance(); applied.items = applied.items.map(item => ({...item, x: 3.5}));
  const two = await save(store, project.id, applied, 'save-two');
  assert.equal(two.firstRecommendationVersion, false); assert.equal(two.version.editedSinceSuggestion, true);
  assert.deepEqual(two.version.recommendation, suggestion);
  assert.equal((await store.getPlanVersion('alice', project.id, 'save-one')).project.items[0].x, 3);
  const before = await store.get('alice', project.id);
  await assert.rejects(save(store, project.id, {...applied, recommendationId: 'forged'}, 'forged-save'), {code: 'SUGGESTION_EXPIRED'});
  await assert.rejects(save(store, project.id, {...applied, items: [{...applied.items[0], id: 'other'}]}, 'mismatch-save'), {code: 'SUGGESTION_MISMATCH'});
  assert.deepEqual(await store.get('alice', project.id), before);
  assert.throws(() => validate(projectSchema, {...applied, recommendation: suggestion}), {code: 'INVALID_INPUT'});
  await store.remove('alice', project.id);
  assert.equal([...db.rows.keys()].some(key => key.startsWith(`users/alice/projects/${project.id}`)), false);
});

test('unsaved receipts adopt on ordinary project save; expired and other-project receipts cannot be attached', async () => {
  const {store, advance} = fixture(), body = reviewed(), suggestion = plan(body);
  await store.saveAnalysis('alice', {id: body.review.analysisId});
  await store.stagePlan('alice', body, suggestion);
  const applied = {...body, items: suggestion.items, recommendationId: suggestion.id};
  const project = await store.save('alice', null, applied);
  advance(); assert.equal((await save(store, project.id, applied, 'first')).version.source, 'suggestion');
  const foreign = await store.save('alice', null, draft());
  await store.saveAnalysis('alice', {id: body.review.analysisId});
  await assert.rejects(save(store, foreign.id, applied, 'foreign'), {code: 'SUGGESTION_EXPIRED'});
  const next = {...suggestion, id: 'expires'};
  await store.stagePlan('alice', body, next, project.id); advance();
  await assert.rejects(save(store, project.id, {...applied, recommendationId: next.id}, 'expired'), {code: 'SUGGESTION_EXPIRED'});
});

test('history is owner-scoped, paginated by sequence and deleted completely with the project', async () => {
  const {store, db} = fixture(), body = draft(), project = await store.save('alice', null, body);
  for (let i = 1; i <= 23; i++) await save(store, project.id, body, `save-${i}`);
  const first = await store.listPlanVersions('alice', project.id), second = await store.listPlanVersions('alice', project.id, first.nextCursor);
  assert.equal(first.plans.length, 20); assert.deepEqual(second.plans.map(p => p.number), [3, 2, 1]); assert.equal(second.nextCursor, null);
  for (const operation of [() => store.listPlanVersions('bob', project.id), () => store.getPlanVersion('bob', project.id, 'save-1'), () => store.savePlanVersion('bob', project.id, {requestId: 'foreign', label: '', project: body})]) await assert.rejects(operation(), {code: 'PROJECT_NOT_FOUND'});
  await assert.rejects(store.listPlanVersions('alice', project.id, 'missing'), {code: 'PLAN_VERSION_NOT_FOUND'});
  const erase = db.recursiveDelete; let fail = true;
  db.recursiveDelete = async ref => {if (fail) {fail = false; throw new Error('temporary transport failure');} return erase(ref);};
  await assert.rejects(store.remove('alice', project.id));
  await assert.rejects(save(store, project.id, body, 'save-after-delete'), {code: 'PROJECT_NOT_FOUND'});
  await store.remove('alice', project.id);
  assert.equal([...db.rows.keys()].some(key => key.startsWith(`users/alice/projects/${project.id}`)), false);
});

test('history routes require verified identity and strict inputs even with planning disabled', async t => {
  const {store} = fixture(), project = await store.save('alice', null, draft());
  const events = [], instance = createApp({config: readConfig({}), projectStore: store, verifyToken: async uid => ({uid}), telemetryService: {context: () => null, event: async (...args) => events.push(args)}});
  const server = instance.app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => {instance.close(); await new Promise(resolve => server.close(resolve));});
  const request = (path = '', body, uid = 'alice') => fetch(`http://127.0.0.1:${server.address().port}/api/projects/${project.id}/plans${path}`, {headers: {...(uid ? {Authorization: `Bearer ${uid}`} : {}), 'Content-Type': 'application/json'}, ...(body ? {method: 'POST', body: JSON.stringify(body)} : {})});
  const payload = {requestId: 'version-one', label: 'Layout', project: draft()};
  assert.equal((await request('', payload, '')).status, 401);
  assert.equal((await request('', {...payload, uid: 'bob'})).status, 400);
  assert.equal((await request('', {...payload, label: 'x'.repeat(81)})).status, 400);
  assert.equal((await request('?uid=bob')).status, 400);
  assert.equal((await request('', payload, 'bob')).status, 404);
  assert.equal((await request('', payload)).status, 201);
  assert.equal((await request('', payload)).status, 201);
  assert.equal((await request('/version-one', undefined, 'bob')).status, 404);
  assert.equal((await request('/missing')).status, 404);
  assert.equal((await (await request('/version-one')).json()).version.label, 'Layout');
  assert.equal((await (await request()).json()).plans.length, 1);
  assert.equal(events.length, 1);
  assert.deepEqual(events.at(-1), ['plan_version_saved', null, {source: 'manual', edited_after_suggestion: false, first_recommendation_version: false}]);
});

test('legacy saved explanations without requirement links remain usable', async () => {
  const {store} = fixture(), body = reviewed(), legacy = plan(body);
  delete legacy.requirements; for (const change of legacy.changes) delete change.requirementIds;
  await store.saveAnalysis('alice', {id: body.review.analysisId});
  const project = await store.save('alice', null, body);
  await store.stagePlan('alice', body, legacy, project.id);
  const snapshot = await save(store, project.id, {...body, items: legacy.items, recommendationId: legacy.id}, 'legacy-version');
  assert.deepEqual(snapshot.version.recommendation, legacy);
});
