import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {execFileSync} from 'node:child_process';
import {createApp} from '../src/app.js';
import {readConfig} from '../src/config.js';
import {validateAudio} from '../src/services/media.js';
import {GeminiService} from '../src/services/gemini.js';
import {Telemetry} from '../src/services/telemetry.js';
import {ApiError} from '../src/errors.js';
const voice = {transcript: 'Keep the desk.', goals: ['More space'], retain: ['Desk'], changes: [], priorities: [], measurements: []};
const photo = {furniture: [{id: 'desk', name: 'Desk', observation: 'Wooden desk', uncertainty: '', sourcePhotoIds: ['p1']}], uncertainties: []};
const draft = {name: 'Test room', room: {width: 4, depth: 4}, items: [{id: 'desk', name: 'Desk', x: 1, y: 1, width: 1, depth: .5, angle: 0, color: '#123456'}], review: null};
async function fixture(t, overrides = {}) {
  const calls = [], rows = new Map();
  const store = {
    list: async uid => [...rows.values()].filter(p => p.uid === uid).map(({uid, ...p}) => p),
    get: async (uid, id) => {const p = rows.get(id); if (!p || p.uid !== uid) throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Missing'); const {uid: _, ...body} = p; return body;},
    save: async (uid, id, body) => {id ||= `room-${rows.size}`; if (rows.has(id) && rows.get(id).uid !== uid) throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Missing'); rows.set(id, {uid, id, ...body}); return store.get(uid, id);},
    remove: async (uid, id) => {await store.get(uid, id); rows.delete(id);},
    reserveAnalysis: async uid => calls.push(['reserve', uid]), saveAnalysis: async (uid, result) => calls.push(['persist', uid, result]),
    getAnalysis: async () => {throw new ApiError(404, 'ANALYSIS_NOT_FOUND', 'Missing');},
  };
  const config = readConfig({FIRESTORE_ENABLED: 'true', GEMINI_ENABLED: 'true'});
  const instance = createApp({config, verifyToken: async token => ({uid: token}), projectStore: store,
    photosService: {image: async (uid, session, id) => {calls.push(['photo', uid, session, id]); if (session !== 'owned') throw new ApiError(404, 'SESSION_NOT_FOUND', 'Missing'); return {bytes: Buffer.from('actual-photo'), mimeType: 'image/jpeg'};}},
    modelService: {photo: async images => {calls.push(['model-photo', images]); return photo;}, audio: async audio => {calls.push(['model-audio', audio.bytes.toString()]); return voice;}},
    readAudio: async file => {assert.equal(file.buffer.toString(), 'real-audio'); return {bytes: file.buffer, mimeType: 'audio/webm'};}, ...overrides});
  const server = instance.app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => {instance.close(); await new Promise(resolve => server.close(resolve));});
  return {calls, request: (path, options = {}, uid = 'alice') => fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {...options, headers: {Authorization: `Bearer ${uid}`, ...options.headers}})};
}
const json = body => ({method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
function media(session = 'owned', extra = {}) {
  const body = new FormData(); body.append('metadata', JSON.stringify({photoSelection: {sessionId: session, itemIds: ['p1']}, audio: {durationMs: 1500}, ...extra})); body.append('audio', new Blob(['real-audio'], {type: 'audio/webm'}), 'brief.webm'); return {method: 'POST', body};
}
test('project API validates strict payloads and passes only verified identity to storage', async t => {
  const {request} = await fixture(t);
  let response = await request('/projects', json({...draft, uid: 'bob'})); assert.equal(response.status, 400);
  response = await request('/projects', json(draft)); assert.equal(response.status, 201); const {project} = await response.json();
  assert.equal((await request(`/projects/${project.id}`, {}, 'bob')).status, 404);
  assert.deepEqual((await (await request('/projects', {}, 'bob')).json()).projects, []);
  assert.equal((await request(`/projects/${project.id}`, {method: 'DELETE'}, 'bob')).status, 404);
  assert.equal((await request(`/projects/${project.id}`, {method: 'DELETE'})).status, 204);
  assert.equal((await request(`/projects/${project.id}`)).status, 404);
});
test('analysis retrieves owned photo bytes and voice, persists structured results and rejects forged metadata before model calls', async t => {
  const {request, calls} = await fixture(t);
  assert.equal((await request('/analyses', media('other-owner'))).status, 404);
  assert.equal(calls.some(call => call[0].startsWith('model')), false);
  assert.equal((await request('/analyses', media('owned', {owner: 'bob'}))).status, 400);
  const response = await request('/analyses', media()); assert.equal(response.status, 201);
  const {analysis} = await response.json(); assert.deepEqual(analysis.audio, voice);
  assert.equal(calls.find(call => call[0] === 'model-photo')[1][0].bytes.toString(), 'actual-photo');
  assert.equal(calls.find(call => call[0] === 'model-audio')[1], 'real-audio');
  assert.equal(calls.find(call => call[0] === 'persist')[1], 'alice');
  assert.equal(JSON.stringify(analysis).includes('real-audio'), false);
});
test('Gemini boundary uses media bytes and rejects blocked, malformed and invented sources', async () => {
  const config = readConfig({GEMINI_ENABLED: 'true'}); let result = {text: JSON.stringify(photo), candidates: [{finishReason: 'STOP'}]}, captured;
  const service = new GeminiService(config, {client: {models: {generateContent: async request => {captured = request; return result;}}}});
  const image = {id: 'p1', bytes: Buffer.from('image-bytes'), mimeType: 'image/jpeg'};
  await service.photo([image]); assert.equal(captured.contents[0].parts.at(-1).inlineData.data, image.bytes.toString('base64'));
  await service.photo([image,{...image,id:'p2',wall:'left'}]);
  const parts = captured.contents[0].parts;
  assert.equal(parts.filter(part => part.inlineData).length,2);
  assert.match(parts.at(-2).text,/p2 .*facing the left wall/);
  const evidence = {photoId:'p1',width:.2,depth:.15};
  const observed = {...photo.furniture[0],placement:null,sourcePhotoIds:['p1','p2'],viewSpans:[evidence,{...evidence,photoId:'p2'}]};
  result = {...result,text:JSON.stringify({...photo,furniture:[observed]})};
  const copy = {...image,id:'p2'};
  assert.equal((await service.photo([image,copy])).furniture[0].sizeEstimate,undefined);
  const [combined] = (await service.photo([image,{...copy,bytes:Buffer.from('second view')}])).furniture;
  assert.deepEqual(combined.sizeEstimate,{width:.2,depth:.15,sourcePhotoIds:['p1','p2']});
  assert.equal(combined.placement,null);
  assert.equal(combined.viewSpans,undefined);
  const originals = [{...image,id:'long-picker-id-01'},{...copy,id:'long-picker-id-02',bytes:Buffer.from('other')}];
  const [restored] = (await service.photo(originals)).furniture;
  assert.deepEqual(restored.sourcePhotoIds,originals.map(i=>i.id));
  assert.deepEqual(restored.sizeEstimate.sourcePhotoIds,restored.sourcePhotoIds);
  assert.equal(JSON.stringify(captured.contents).includes('long-picker-id'),false);
  const frontViews=[{photoId:'p1',direction:'left',cue:'Visible backrest on the right'},{photoId:'p2',direction:'left',cue:'Seat opens to the left'}];
  result={...result,text:JSON.stringify({...photo,furniture:[{...observed,frontViews}]})};
  const labeled=originals.map((view,index)=>({...view,wall:index?'left':'top'}));
  const [agreed]=(await service.photo(labeled)).furniture;
  assert.deepEqual(agreed.photoFront,{direction:'left',cue:frontViews[0].cue,sourcePhotoIds:labeled.map(view=>view.id)});
  frontViews[1].direction='right';
  result={...result,text:JSON.stringify({...photo,furniture:[{...observed,frontViews}]})};
  assert.equal((await service.photo(labeled)).furniture[0].photoFront,undefined);
  for (const invalid of [{...result, text: '{}'}, {...result, candidates: [{finishReason: 'SAFETY'}]}, {...result, text: JSON.stringify({...photo, furniture: [{...photo.furniture[0], sourcePhotoIds: ['someone-else']}]})}]) {
    result = invalid; await assert.rejects(service.photo([image]), error => error.status === 502);
  }
});
test('audio validation uses encoded timing, rejects claimed MIME, silence-length abuse and video', async () => {
  for (const [format, codec] of [['webm', 'libopus'], ['mp4', 'aac']]) {
    const bytes = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1.5', '-c:a', codec, ...(format === 'mp4' ? ['-movflags', 'frag_keyframe+empty_moov'] : []), '-f', format, 'pipe:1'], {maxBuffer: 1024 * 1024});
    const audio = await validateAudio({buffer: bytes, mimetype: 'image/jpeg'}); assert.ok(audio.durationMs >= 1400 && audio.durationMs < 1700); assert.equal(audio.mimeType, `audio/${format}`);
  }
  await assert.rejects(validateAudio({buffer: Buffer.from('not audio'), mimetype: 'audio/webm'}), error => error.status === 415);
  const short = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=0.1', '-c:a', 'libopus', '-f', 'webm', 'pipe:1']);
  await assert.rejects(validateAudio({buffer: short}), error => error.code === 'AUDIO_DURATION');
  const video = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=size=32x32:duration=1.5', '-f', 'lavfi', '-i', 'sine=duration=1.5', '-c:v', 'libvpx', '-c:a', 'libopus', '-f', 'webm', 'pipe:1']);
  await assert.rejects(validateAudio({buffer: video}), error => error.code === 'INVALID_AUDIO');
});
test('frontend error intake accepts bounded categories and rejects private free text', async t => {
  const {request} = await fixture(t);
  assert.equal((await request('/client-errors', json({kind: 'runtime', stage: 'workspace'}))).status, 204);
  assert.equal((await request('/client-errors', json({kind: 'private transcript', stage: 'workspace'}))).status, 400);
  assert.equal((await request('/client-errors', json({kind: 'runtime', stage: 'workspace', transcript: 'private'}))).status, 400);
  for (let i = 0; i < 5; i++) await request('/client-errors', json({kind: 'runtime', stage: 'workspace'}));
  assert.equal((await request('/client-errors', json({kind: 'runtime', stage: 'workspace'}))).status, 429);
});
test('GA4 server delivery requires browser identity and sends only outcome parameters', async () => {
  let sent;
  const telemetry = new Telemetry(readConfig({GA4_MEASUREMENT_ID: 'G-TEST', GA4_API_SECRET: 'test-private-secret'}), {fetchImpl: async (url, request) => {sent = {url, body: JSON.parse(request.body)}; return {ok: true};}});
  await telemetry.event('project_saved', null); assert.equal(sent, undefined);
  assert.equal(telemetry.context({get: () => 'not-an-analytics-id'}), null);
  await telemetry.event('project_saved', {clientId: '123.456', sessionId: '789'}, {has_analysis: 1, operation: 'create'});
  assert.equal(sent.url.searchParams.get('measurement_id'), 'G-TEST');
  assert.deepEqual(sent.body, {client_id: '123.456', events: [{name: 'project_saved', params: {has_analysis: 1, operation: 'create', session_id: 789, engagement_time_msec: 1}}]});
  assert.equal(JSON.stringify(sent.body).includes('test-private-secret'), false);
});
test('analysis sends one GA4 event per Gemini attempt without media or identity data', async t => {
  const config = readConfig({FIRESTORE_ENABLED: 'true', GEMINI_ENABLED: 'true', GA4_MEASUREMENT_ID: 'G-TEST', GA4_API_SECRET: 'test-private-secret'});
  const batches = [];
  let failVoice = false;
  const telemetry = new Telemetry(config, {fetchImpl: async (_url, request) => {
    batches.push(JSON.parse(request.body));
    return {ok: false};
  }});
  const modelService = new GeminiService(config, {client: {models: {generateContent: async request => {
    const mimeType = request.contents[0].parts.at(-1).inlineData.mimeType;
    if (mimeType === 'audio/webm' && failVoice) throw new Error('private provider detail');
    return {text: JSON.stringify(mimeType === 'audio/webm' ? voice : photo), candidates: [{finishReason: 'STOP'}]};
  }}}});
  const {request} = await fixture(t, {config, modelService, telemetryService: telemetry});
  const analyticsHeaders = {'X-Analytics-Client-Id': '123.456', 'X-Analytics-Session-Id': '789'};
  assert.equal((await request('/analyses', media())).status, 201);
  assert.deepEqual(batches, []);
  assert.equal((await request('/analyses', {...media(), headers: analyticsHeaders})).status, 201);
  failVoice = true;
  assert.equal((await request('/analyses', {...media(), headers: analyticsHeaders})).status, 502);
  const geminiEvent = (operation, outcome) => ({
    name: 'gemini_api_call', params: {operation, outcome, session_id: 789, engagement_time_msec: 1},
  });
  assert.deepEqual(batches.filter(batch => batch.events[0].name === 'gemini_api_call'), [
    {client_id: '123.456', events: [geminiEvent('photo_analysis', 'completed'), geminiEvent('audio_analysis', 'completed')]},
    {client_id: '123.456', events: [geminiEvent('photo_analysis', 'completed'), geminiEvent('audio_analysis', 'failed')]},
  ]);
});
test('a planning deadline preserves telemetry for a provider call still in flight', async () => {
  const config = readConfig({GA4_MEASUREMENT_ID: 'G-TEST', GA4_API_SECRET: 'test-private-secret'});
  let payload, finish;
  const telemetry = new Telemetry(config, {fetchImpl: async (_url, request) => {
    payload = JSON.parse(request.body);
    return {ok: true};
  }});
  const headers = {'X-Analytics-Client-Id': '123.456', 'X-Analytics-Session-Id': '789'};
  const deadline = new ApiError(504, 'PLANNING_TIMEOUT', 'Planner deadline expired');
  await assert.rejects(telemetry.withGeminiCalls({get: name => headers[name]}, startCall => {
    startCall('room_requirements')('completed');
    finish = startCall('room_layout');
    throw deadline;
  }), deadline);
  finish('completed');
  assert.deepEqual(payload.events.map(({params}) => [params.operation, params.outcome]), [
    ['room_requirements', 'completed'], ['room_layout', 'failed'],
  ]);
});
test('frontend caught failures are deduplicated, categorized, bounded and detached on sign-out', async () => {
  const {installErrorReporting, reportFailure} = await import('../../frontend/src/telemetry.js');
  const previous = globalThis.window, reports = [];
  globalThis.window = {addEventListener() {}, removeEventListener() {}};
  try {
    const dispose = installErrorReporting((...args) => reports.push(args));
    const privateError = new Error('A private transcript must never be reported');
    reportFailure('recorder', privateError); reportFailure('analysis', privateError);
    for (let i = 0; i < 8; i++) reportFailure('projects', new Error('private'));
    assert.equal(reports.length, 5); assert.deepEqual(reports[0], ['operation', 'recorder']);
    assert.equal(JSON.stringify(reports).includes('private'), false);
    dispose(); reportFailure('photos', new Error('later')); assert.equal(reports.length, 5);
  } finally {globalThis.window = previous;}
});

test('camera headings are optional, unique, and belong to a selected photo', async () => {
  const {metadataSchema} = await import('../src/schemas.js');
  const selection = {sessionId:'s',itemIds:['a','b']};
  const accepts = views => metadataSchema.safeParse({audio:{durationMs:1600},photoSelection:{...selection,views}}).success;
  assert.ok(accepts(undefined));
  assert.ok(accepts([{id:'b',wall:'left'}]));
  assert.equal(accepts([{id:'z',wall:'left'}]),false);
  assert.equal(accepts([{id:'a',wall:'top'},{id:'a',wall:'right'}]),false);
  assert.equal(accepts([{id:'a',wall:'unknown'}]),false);
});

test('device photos and an optional typed goal use one photo analysis and no audio call', async t => {
  const {request, calls} = await fixture(t);
  for (const goal of [undefined, 'Leave the window clear']) {
    const form = new FormData();
    form.append('metadata', JSON.stringify({photoSelection:{itemIds:['p1']}, goal}));
    form.append('photo', new Blob([Buffer.from([137,80,78,71,13,10,26,10])]), 'sample.png');
    const response = await request('/analyses', {method:'POST', body:form});
    assert.equal(response.status,201);
    const {analysis} = await response.json();
    assert.deepEqual(analysis.audio.goals,goal ? [goal] : []);
    assert.equal(analysis.audio.transcript,'');
  }
  assert.equal(calls.filter(([kind])=>kind==='model-photo').length,2);
  assert.equal(calls.some(([kind])=>kind==='model-audio' || kind==='photo'),false);
  const invalid = new FormData();
  invalid.append('metadata',JSON.stringify({photoSelection:{itemIds:['p1']}}));
  invalid.append('photo',new Blob(['unsupported'],{type:'image/jpeg'}),'example.jpg');
  assert.equal((await request('/analyses',{method:'POST',body:invalid})).status,415);
  assert.equal(calls.filter(([kind])=>kind==='reserve').length,2);
});
