import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {spawnSync} from 'node:child_process';
import ffmpeg from 'ffmpeg-static';
import {createApp} from '../src/app.js';
import {readConfig} from '../src/config.js';
import {ApiError} from '../src/errors.js';
import {normalizeAudio} from '../src/services/audio.js';
import {AnalysisService} from '../src/services/analyses.js';
import {geminiAnalysisSchema, readModelAnalysis} from '../src/services/analysis-schema.js';

const output = () => ({photo: {furniture: [{id: 'desk', name: 'Desk', observation: 'By the window', sourcePhotoIds: ['photo-1'], uncertainty: 'Confirm size'}], uncertainties: ['Door not visible']},
  audio: {transcript: 'Keep my desk', goals: ['Work corner'], retain: ['Desk'], changes: [], priorities: [], measurements: []}});
const decoded = {bytes: Buffer.from('decoded recording'), mimeType: 'audio/wav', durationMs: 1100};
const config = () => readConfig({GEMINI_API_KEY: 'test-key-never-expose'});
const input = {selection: {sessionId: 'selection', itemIds: ['photo-1']}, bytes: Buffer.from('recording')};
const photos = {async image(uid, session, id) {
  if (uid !== 'alice' || session !== 'selection' || id !== 'photo-1') throw new ApiError(404, 'PHOTO_NOT_FOUND', 'Not found');
  return {bytes: Buffer.from('actual photo bytes'), mimeType: 'image/jpeg'};
}};
async function done(service, uid, id) {
  for (let i = 0; i < 200; i++) {
    const job = service.get(uid, id);
    if (!['queued', 'processing'].includes(job.status)) return job;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  throw new Error('Job did not finish');
}
function service(t, options = {}) {
  const s = new AnalysisService(config(), photos, {decode: async () => decoded,
    client: {models: {generateContent: async () => ({text: JSON.stringify(output()), candidates: [{finishReason: 'STOP'}]})}}, ...options});
  t.after(() => s.close()); return s;
}

test('Gemini receives owned image bytes and actual decoded audio; schema and provenance match the frontend', async t => {
  let request;
  const s = service(t, {client: {models: {generateContent: async value => {
    request = value; return {text: JSON.stringify(output()), candidates: [{finishReason: 'STOP'}]};
  }}}});
  s.reserve('alice'); const {id} = s.start('alice', input);
  assert.throws(() => s.get('bob', id), {status: 404});
  const result = await done(s, 'alice', id);
  assert.equal(result.status, 'completed'); assert.deepEqual(result.audio, output().audio);
  const media = request.contents[0].parts.filter(p => p.inlineData).map(p => p.inlineData);
  assert.equal(Buffer.from(media[0].data, 'base64').toString(), 'actual photo bytes');
  assert.equal(Buffer.from(media[1].data, 'base64').toString(), 'decoded recording');
  assert.equal(media[1].mimeType, 'audio/wav'); assert.deepEqual(request.config.responseJsonSchema, geminiAnalysisSchema);
  assert.equal(JSON.stringify(result).includes('test-key'), false);
});

test('schema rejects invented photo references, duplicate IDs, missing fields and extra properties', () => {
  for (const change of [v => v.photo.furniture[0].sourcePhotoIds.push('foreign'),
    v => v.photo.furniture.push({...v.photo.furniture[0]}), v => delete v.audio.transcript,
    v => {v.ownerUid = 'bob';}, v => {v.audio.transcript = 'x'.repeat(4001);},
    v => {v.photo.uncertainties = Array(101).fill('note');}]) {
    const value = output(); change(value);
    assert.throws(() => readModelAnalysis(JSON.stringify(value), ['photo-1']), {code: 'INVALID_ANALYSIS'});
  }
  assert.throws(() => readModelAnalysis('not json', ['photo-1']), {code: 'INVALID_ANALYSIS'});
});

test('photo placement estimates are optional for old analyses, nullable when uncertain, and validated before use', () => {
  for (const placement of [null, {x: .1, y: .2, width: .3, depth: .4, angle: 90}]) {
    const value = output(); value.photo.furniture[0].placement = placement;
    assert.deepEqual(readModelAnalysis(JSON.stringify(value), ['photo-1']).photo.furniture[0].placement, placement);
  }
  for (const placement of [{x: .9, y: .2, width: .3, depth: .4, angle: 0},
    {x: .1, y: .2, width: 0, depth: .4, angle: 0}, {x: .1, y: .2, width: .3, depth: .4, angle: 45}]) {
    const value = output(); value.photo.furniture[0].placement = placement;
    assert.throws(() => readModelAnalysis(JSON.stringify(value), ['photo-1']), {code: 'INVALID_ANALYSIS'});
  }
});

test('foreign photo references fail before calling Gemini', async t => {
  const s = service(t, {client: {models: {generateContent: () => assert.fail('must not call Gemini')}}});
  s.reserve('bob'); const {id} = s.start('bob', input);
  assert.equal((await done(s, 'bob', id)).error.code, 'PHOTO_NOT_FOUND');
});

test('oversized combined media and unsupported images fail before calling Gemini', async t => {
  for (const [image, code] of [
    [{bytes: Buffer.alloc(12 * 1024 * 1024), mimeType: 'image/jpeg'}, 'ANALYSIS_MEDIA_TOO_LARGE'],
    [{bytes: Buffer.from('image'), mimeType: 'image/gif'}, 'UNSUPPORTED_ANALYSIS_IMAGE'],
  ]) {
    const s = service(t, {client: {models: {generateContent: () => assert.fail('must not call Gemini')}}});
    s.photos = {image: async () => image};
    s.reserve('alice'); const {id} = s.start('alice', input);
    assert.equal((await done(s, 'alice', id)).error.code, code);
  }
});

test('provider errors, quota, blocked output and deadline fail without leaking provider messages', async t => {
  for (const [generateContent, code] of [
    [async () => {throw Object.assign(new Error('secret provider text'), {status: 429});}, 'GEMINI_BUSY'],
    ...[[500, 'GEMINI_OVERLOADED'], [503, 'GEMINI_OVERLOADED'], [504, 'GEMINI_TIMEOUT'],
      [401, 'GEMINI_ACCESS_DENIED'], [403, 'GEMINI_ACCESS_DENIED'], [404, 'GEMINI_MODEL_UNAVAILABLE'],
      [400, 'GEMINI_REQUEST_REJECTED']].map(([status, code]) => [async () => {throw Object.assign(new Error('secret provider text'), {status});}, code]),
    [async () => {throw new Error('secret provider text');}, 'GEMINI_UNAVAILABLE'],
    [async () => ({candidates: [{finishReason: 'SAFETY'}]}), 'ANALYSIS_INCOMPLETE'],
    [async () => new Promise(() => {}), 'ANALYSIS_TIMEOUT'],
  ]) {
    const s = service(t, {client: {models: {generateContent}}, timeoutMs: 30});
    s.reserve('alice'); const {id} = s.start('alice', input);
    const result = await done(s, 'alice', id);
    assert.equal(result.error.code, code); assert.equal(JSON.stringify(result).includes('secret provider text'), false);
    assert.equal(s.active.size, 0);
  }
});

test('capacity is bounded, a user cannot start twice, results expire, and configuration is required', async t => {
  let now = 1000;
  const s = service(t, {now: () => now});
  s.reserve('alice'); assert.throws(() => s.reserve('alice'), {status: 429});
  const {id} = s.start('alice', input); await done(s, 'alice', id);
  now += 31 * 60_000; assert.throws(() => s.get('alice', id), {status: 404});
  for (const uid of ['a', 'b', 'c', 'd']) s.reserve(uid);
  assert.throws(() => s.reserve('e'), {status: 429});
  const unconfigured = new AnalysisService(readConfig({}), photos); t.after(() => unconfigured.close());
  assert.throws(() => unconfigured.reserve('alice'), {code: 'GEMINI_NOT_CONFIGURED'});
});

async function http(t) {
  const analyses = service(t);
  const app = createApp({config: config(), analysisService: analyses, verifyToken: async uid => ({uid})});
  const server = app.app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => {app.close(); await new Promise(resolve => server.close(resolve));});
  return {analyses, request: (path, options) => fetch(`http://127.0.0.1:${server.address().port}${path}`, options)};
}
function form({metadata = JSON.stringify({photoSelection: {sessionId: 'selection', itemIds: ['photo-1']}, audio: {durationMs: 1100}}), type = 'audio/webm', bytes = 'recording'} = {}) {
  const data = new FormData(); data.append('metadata', metadata); data.append('audio', new Blob([bytes], {type}), 'voice.webm'); return data;
}
test('multipart API enforces auth/origin, returns a pollable owner-scoped job and never exposes API key', async t => {
  const {analyses, request} = await http(t);
  assert.equal((await request('/api/analyses', {method: 'POST', body: form()})).status, 401);
  assert.equal((await request('/api/analyses', {method: 'POST', headers: {Authorization: 'Bearer alice', Origin: 'https://foreign.test'}, body: form()})).status, 403);
  const response = await request('/api/analyses', {method: 'POST', headers: {Authorization: 'Bearer alice'}, body: form()});
  assert.equal(response.status, 202); const {analysis} = await response.json();
  await done(analyses, 'alice', analysis.id);
  const result = await request(`/api/analyses/${analysis.id}`, {headers: {Authorization: 'Bearer alice'}});
  assert.equal(result.headers.get('cache-control'), 'no-store'); assert.equal((await result.json()).analysis.status, 'completed');
  assert.equal((await request(`/api/analyses/${analysis.id}`, {headers: {Authorization: 'Bearer bob'}})).status, 404);
  assert.equal((await (await request('/api/config')).text()).includes('test-key'), false);
});

test('invalid multipart metadata, wrong media and oversized uploads release capacity', async t => {
  const {analyses, request} = await http(t);
  for (const [body, status] of [[form({metadata: '{'}), 400], [form({type: 'video/webm'}), 415],
    [form({metadata: JSON.stringify({photoSelection: {sessionId: 's', itemIds: ['p', 'p']}, audio: {durationMs: 1100}})}), 400],
    [form({bytes: Buffer.alloc(10 * 1024 * 1024 + 1)}), 413]]) {
    const response = await request('/api/analyses', {method: 'POST', headers: {Authorization: 'Bearer alice'}, body});
    assert.equal(response.status, status); assert.equal(analyses.active.size, 0);
  }
});

function recording(format, seconds) {
  const result = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=16000',
    '-t', String(seconds), '-ac', '1', ...(format === 'mp4' ? ['-movflags', 'frag_keyframe+empty_moov'] : []), '-f', format, 'pipe:1'], {windowsHide: true, maxBuffer: 8 * 1024 * 1024});
  assert.equal(result.status, 0, result.stderr?.toString()); return result.stdout;
}
test('real decoder accepts browser WebM/MP4, rejects fake bytes and measures actual duration independently of metadata', async () => {
  for (const format of ['webm', 'mp4']) {
    const result = await normalizeAudio(recording(format, 1.2));
    assert.equal(result.bytes.toString('ascii', 0, 4), 'RIFF');
    assert.ok(result.durationMs >= 1000 && result.durationMs < 1600);
  }
  await assert.rejects(normalizeAudio(Buffer.from('not audio')), {code: 'INVALID_AUDIO'});
  await assert.rejects(normalizeAudio(recording('wav', .3)), {code: 'INVALID_AUDIO'});
  await assert.rejects(normalizeAudio(recording('wav', 121)), {code: 'AUDIO_TOO_LONG'});
});
