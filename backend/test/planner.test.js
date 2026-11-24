import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createApp} from '../src/app.js';
import {readConfig} from '../src/config.js';
import {recommendationSchema} from '../src/schemas.js';
import {ApiError} from '../src/errors.js';
import {LayoutPlanner} from '../src/services/planner.js';
import {validateSuggestion} from '../../shared/layout-suggestions.js';

const config = () => readConfig({PLANNING_ENABLED: 'true', GEMINI_ENABLED: 'true', FIRESTORE_ENABLED: 'true'});
export function planningDraft() {
  const items = [{id: 'desk', name: 'Desk', x: 1.23, y: 2.1, width: 1.6, depth: .7, angle: 90, color: '#7b9277'},
    {id: 'sofa', name: 'Sofa', x: 3.5, y: 1.5, width: 2, depth: .9, angle: 0, color: '#cfac89'}];
  return {name: 'Room suggestion', room: {width: 7, depth: 5},
    items, review: {analysisId: 'owned-analysis', inventory: items.map(({id, name, width, depth}) => ({
      id, name, observation: '', uncertainty: '', sourcePhotoIds: [], dimensions: {width, depth, confirmed: true},
    })),
      audio: {transcript: 'Private words', goals: ['Clear doorway'], changes: ['Move the desk'], retain: ['Sofa'], priorities: ['Keep room to move'], measurements: []},
      geometry: {width: 7, depth: 5, confirmed: true, door: {x: 0, y: 0, width: .9, depth: .9, confirmed: true}}}};
}
const stages = {
  room_requirements: {goals: ['Clear doorway'], priorities: ['Keep room to move'], unresolved: []},
  room_layout: {placements: [{id: 'desk', x: 1, y: 1, angle: 0, reason: 'Keep the entrance open.'}, {id: 'sofa', x: 4, y: 2, angle: 0, reason: 'Retain the sofa.'}]},
  room_explanation: {summary: 'A more open entrance.', steps: ['Move the desk, then the sofa.'], tradeoffs: ['Window positions are unknown.'], unmetRequirementIds: [], changes: [
    {itemId: 'desk', reason: 'The desk at X 1 m and Y 1 m leaves the reviewed door area clear.', requirementIds: ['goals-0', 'door-clearance']},
    {itemId: 'sofa', reason: 'Keep the sofa at X 4 m and Y 2 m, as requested.', requirementIds: ['retain-0']}]},
};
test('actual ADK workflow runs requirements/layout/explanation through the existing Vertex boundary and validates before explaining', async () => {
  const calls = [], observed = [], draft = planningDraft(), before = structuredClone(draft);
  const planner = new LayoutPlanner(config(), {model: {generate: async (kind, _schema, parts, _signal, _requestId, recordCall) => {
    calls.push({kind, text: JSON.stringify(parts)});
    recordCall(kind)('completed');
    return structuredClone(stages[kind]);
  }}});
  const plan = await planner.suggest(draft, {recordCall: kind => outcome => observed.push({kind, outcome})});
  assert.deepEqual(calls.map(call => call.kind), ['room_requirements', 'room_layout', 'room_explanation']);
  assert.deepEqual(observed, calls.map(({kind}) => ({kind, outcome: 'completed'})));
  assert.ok(calls[0].text.includes('Clear doorway')); assert.equal(calls[0].text.includes('Private words'), false);
  assert.ok(calls[1].text.includes('requirements')); assert.ok(calls[2].text.includes('checkedCandidate'));
  assert.equal(plan.items[0].x, 1); assert.equal(plan.items[0].width, draft.items[0].width);
  assert.deepEqual(draft, before); assert.deepEqual(plan.room, draft.room);
});
test('explanation links use exact reviewed statements and checked positions rather than layout-agent reasons', async () => {
  const draft = planningDraft(), calls = [];
  draft.review.audio.goals.push('Get natural light');
  draft.review.inventory[0].observation = 'x'.repeat(1000);
  const planner = new LayoutPlanner(config(), {model: {generate: async (kind, _schema, parts) => {
    calls.push({kind, text: JSON.stringify(parts)}); const value = structuredClone(stages[kind]);
    if (kind === 'room_requirements') {value.goals = ['An invented model goal']; value.unresolved = ['Another invented requirement'];}
    if (kind === 'room_layout') {value.placements[0].x = 1.004; value.placements[0].reason = 'Invented window reasoning';}
    if (kind === 'room_explanation') value.unmetRequirementIds = ['goals-1', 'observation-0'];
    return value;
  }}});
  const plan = await planner.suggest(draft);
  assert.deepEqual(plan.goals, draft.review.audio.goals);
  assert.equal(plan.items[0].x, 1);
  assert.equal(plan.changes[0].reason, stages.room_explanation.changes[0].reason);
  assert.equal(calls.at(-1).text.includes('Invented window reasoning'), false);
  assert.equal(calls.at(-1).text.includes('1.004'), false, 'explanation sees the rounded, validated candidate');
  assert.deepEqual(plan.requirements.find(entry => entry.id === 'goals-0'), {id: 'goals-0', statement: 'Clear doorway', sourcePaths: ['review.audio.goals[0]']});
  assert.deepEqual(plan.unmetGoals, ['Get natural light', 'Desk: ' + 'x'.repeat(1000)]);
  assert.equal(recommendationSchema.safeParse(plan).success, true);
  assert.equal(plan.requirements.some(entry => entry.statement === 'An invented model goal'), false);
  assert.equal(JSON.stringify(plan).includes('invented'), false);
});

test('unlinked, incomplete or blank explanation output is rejected without changing the draft', async () => {
  for (const mutate of [
    value => {value.changes[0].requirementIds = ['invented-window-goal'];},
    value => {value.unmetRequirementIds = ['invented-goal'];},
    value => {value.changes[1].itemId = 'invented-furniture';},
    value => {value.changes[1] = value.changes[0];},
    value => {value.changes.pop();},
    value => {value.changes[0].reason = ' ';},
    value => {value.changes[0].requirementIds = [];},
    value => {value.steps = [];},
  ]) {
    const draft = planningDraft(), before = structuredClone(draft);
    const planner = new LayoutPlanner(config(), {model: {generate: async kind => {
      const value = structuredClone(stages[kind]); if (kind === 'room_explanation') mutate(value); return value;
    }}});
    await assert.rejects(planner.suggest(draft), error => error.status === 502);
    assert.deepEqual(draft, before);
  }
});

test('recoverable overlaps are fitted before explanation and impossible geometry preserves the original draft', async () => {
  const calls = [], draft = planningDraft(), before = structuredClone(draft);
  const planner = new LayoutPlanner(config(), {model: {generate: async kind => {
    calls.push(kind); const result = structuredClone(stages[kind]);
    if (kind === 'room_layout') result.placements[1] = {...result.placements[1], x: 1, y: 1};
    return result;
  }}});
  const fitted = await planner.suggest(draft);
  assert.deepEqual(validateSuggestion(draft, fitted.items), fitted.items);
  assert.deepEqual(calls, ['room_requirements', 'room_layout', 'room_explanation']);
  assert.deepEqual(draft, before);
  const blocked = structuredClone(draft);
  Object.assign(blocked.review.geometry.door, {x:0,y:0,...blocked.room});
  calls.length = 0;
  await assert.rejects(planner.suggest(blocked), {code: 'PLAN_CONFLICT'});
  assert.deepEqual(calls, ['room_requirements', 'room_layout']);
  for (const placements of [[], [...stages.room_layout.placements, stages.room_layout.placements[0]],
    stages.room_layout.placements.map(item => ({...item, id: 'invented'})),
    stages.room_layout.placements.map(item => ({...item, x: 0, y: 0})),
    stages.room_layout.placements.map(item => ({...item, x: 19}))]) assert.throws(() => validateSuggestion(draft, placements));
});
test('disabled or canceled planning does not call a model', async () => {
  let calls = 0; const model = {generate: async () => {calls++;}};
  await assert.rejects(new LayoutPlanner(readConfig({}), {model}).suggest(planningDraft()), {code: 'PLANNING_NOT_CONFIGURED'});
  await assert.rejects(new LayoutPlanner(config(), {model}).suggest(planningDraft(), {signal: AbortSignal.abort()}));
  assert.equal(calls, 0);
});
test('planning HTTP uses verified identity and owned analysis, enforces quota before inference and never saves a project implicitly', async t => {
  const calls = [];
  const instance = createApp({config: config(), verifyToken: async token => ({uid: token}),
    projectStore: {stagePlan: async () => {}, assertPlanningSource: async (...args) => {calls.push(['owner', ...args]); if (args[0] !== 'alice') throw new ApiError(404, 'ANALYSIS_NOT_FOUND', 'Missing');}, reservePlan: async uid => calls.push(['quota', uid])},
    plannerService: {suggest: async draft => {calls.push(['model']); return {id: 'plan-one', items: validateSuggestion(draft, stages.room_layout.placements)};}}});
  const server = instance.app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => {instance.close(); await new Promise(resolve => server.close(resolve));});
  const url = `http://127.0.0.1:${server.address().port}/api/plans`;
  const request = (uid, body) => fetch(url, {method: 'POST', headers: {'Content-Type': 'application/json', ...(uid ? {Authorization: `Bearer ${uid}`} : {})}, body: JSON.stringify(body)});
  assert.equal((await request(null, {project: planningDraft()})).status, 401);
  assert.equal((await request('alice', {project: planningDraft(), uid: 'bob'})).status, 400); assert.equal(calls.length, 0);
  assert.equal((await request('bob', {project: planningDraft()})).status, 404); assert.equal(calls.some(call => call[0] === 'model'), false);
  const response = await request('alice', {project: planningDraft(), projectId: 'my-project'});
  assert.equal(response.status, 201); assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(calls.slice(-3).map(call => call[0]), ['owner', 'quota', 'model']);
  assert.deepEqual(calls.at(-3), ['owner', 'alice', 'owned-analysis', 'my-project']);
});

test('a persisted planning quota rejection prevents every model call', async t => {
  let inference = 0;
  const instance = createApp({config: config(), verifyToken: async uid => ({uid}),
    projectStore: {stagePlan: async () => {}, assertPlanningSource: async () => {}, reservePlan: async () => {throw new ApiError(429, 'PLANNING_DAILY_LIMIT', 'Daily limit reached');}},
    plannerService: {suggest: async () => {inference++;}}});
  const server = instance.app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => {instance.close(); await new Promise(resolve => server.close(resolve));});
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/plans`, {method: 'POST', headers: {Authorization: 'Bearer alice', 'Content-Type': 'application/json'}, body: JSON.stringify({project: planningDraft()})});
  assert.equal(response.status, 429); assert.equal((await response.json()).error.code, 'PLANNING_DAILY_LIMIT'); assert.equal(inference, 0);
});

test('canceling a request aborts the model work and releases the single active planning slot', async t => {
  let begin, aborted, hold = true;
  const started = new Promise(resolve => {begin = resolve;}), stopped = new Promise(resolve => {aborted = resolve;});
  const instance = createApp({config: config(), verifyToken: async uid => ({uid}), projectStore: {stagePlan: async () => {}, assertPlanningSource: async () => {}, reservePlan: async () => {}},
    plannerService: {suggest: async (_draft, {signal}) => {
      begin(); if (hold) await new Promise(resolve => signal.addEventListener('abort', () => {aborted(); resolve();}, {once: true}));
      return {id: 'safe-plan'};
    }}});
  const server = instance.app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => {instance.close(); await new Promise(resolve => server.close(resolve));});
  const url = `http://127.0.0.1:${server.address().port}/api/plans`, controller = new AbortController();
  const options = {method: 'POST', headers: {Authorization: 'Bearer alice', 'Content-Type': 'application/json'}, body: JSON.stringify({project: planningDraft()})};
  const pending = fetch(url, {...options, signal: controller.signal}).catch(error => error);
  await started;
  assert.equal((await fetch(url, options)).status, 429);
  controller.abort(); await pending; await stopped; await new Promise(resolve => setImmediate(resolve));
  hold = false;
  assert.equal((await fetch(url, options)).status, 201);
});
