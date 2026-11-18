import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {createApp} from '../src/app.js';
import {readConfig} from '../src/config.js';
import {reviewedRequirementsSchema} from '../src/schemas.js';
import {ProjectStore} from '../src/services/projects.js';
import {reviewedRequirements} from '../src/services/requirements.js';
import {database} from './helpers/firestore.js';

const fixture = name => JSON.parse(readFileSync(new URL(`../../agents/requirements_agent/fixtures/${name}.json`, import.meta.url)));
const config = readConfig({PLANNING_ENABLED: 'true', FIRESTORE_ENABLED: 'true', GEMINI_ENABLED: 'true', GEMINI_MODEL: 'fixture-model'});

test('requirements preserve the original voice indexes and match furniture by identity', () => {
  const {review} = fixture('normal');
  const desk = review.inventory[0];
  review.inventory = [{...desk, name: 'Office desk'}, {...desk, id: 'chair', name: 'Office chair'}];
  review.audio.goals = ['', 'Clear the doorway'];
  review.audio.retain = ['Keep the office desk ' + 'a'.repeat(979)];
  review.audio.changes = ['Remove the office chair'];
  let result = reviewedRequirementsSchema.parse(reviewedRequirements(review));
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.mustHaves[0].sourcePaths, ['review.audio.goals[1]']);
  assert.equal(review.audio.retain[0].length, 1000);
  review.audio.changes = ['Remove the office desk ' + 'b'.repeat(977)];
  result = reviewedRequirementsSchema.parse(reviewedRequirements(review));
  assert.equal(result.status, 'needs_resolution');
  assert.deepEqual(result.conflicts[0].sourcePaths, ['review.audio.retain[0]', 'review.audio.changes[0]']);
});

test('contradictory fixture reports both conflicts and accepts a rotation that fits', () => {
  const {review} = fixture('contradictory');
  const result = reviewedRequirementsSchema.parse(reviewedRequirements(review));
  assert.deepEqual(result.conflicts.map(entry => entry.id), ['keep-remove-0', 'furniture-fit-0']);
  review.geometry.depth = 6;
  assert.deepEqual(reviewedRequirements(review).conflicts.map(entry => entry.id), ['keep-remove-0']);
});

test('authenticated requirements generation runs ADK and persists only a current result', async t => {
  const store = new ProjectStore(config, {db: database()});
  const {review} = fixture('normal');
  await store.saveAnalysis('alice', {id: review.analysisId});
  const draft = {name: 'Room', review, room: {width: review.geometry.width, depth: review.geometry.depth}, items: [
    {id: review.inventory[0].id, name: review.inventory[0].name, x: 1, y: 1, width: 1, depth: .5, angle: 0, color: '#abcdef'},
  ]};
  const project = await store.save('alice', null, draft);
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  let calls = 0;
  const assessment = {goals: ['Clear the doorway'], priorities: [], unresolved: []};
  const instance = createApp({config, projectStore: store, verifyToken: async token => ({uid: token}), modelService: {generate: async (kind, _schema, parts) => {
    assert.equal(kind, 'room_requirements'); assert.match(JSON.stringify(parts), /sourcePaths/);
    if (++calls === 2) {started.resolve(); await release.promise;}
    return assessment;
  }}});
  const server = instance.app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {release.resolve(); instance.close(); await new Promise(resolve => server.close(resolve));});
  const url = `http://127.0.0.1:${server.address().port}/api/projects/${project.id}`;
  const generate = (uid = 'alice') => fetch(url + '/requirements', {method: 'POST', headers: {Authorization: 'Bearer ' + uid}});
  assert.equal((await generate('bob')).status, 404);
  const first = await generate();
  assert.equal(first.status, 200);
  assert.deepEqual((await first.json()).project.requirements.assessment, assessment);
  assert.deepEqual((await store.save('alice', project.id, {...draft, name: 'Renamed'})).requirements.assessment, assessment);

  const pending = generate();
  await started.promise;
  const changed = structuredClone(draft);
  changed.review.audio.goals = ['New goal'];
  changed.items[0].x = 2;
  await store.save('alice', project.id, changed);
  release.resolve();
  assert.equal((await pending).status, 409);
  const after = await store.get('alice', project.id);
  assert.equal(after.requirements, undefined);
  assert.equal(after.items[0].x, 2);
  assert.deepEqual(after.review.audio.goals, ['New goal']);
});
