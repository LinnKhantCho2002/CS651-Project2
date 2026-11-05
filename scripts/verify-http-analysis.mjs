// Paid, opt-in integration test. Uses real Express routes, audio validation,
// Gemini and Firestore, with synthetic identities/selected-photo fixtures only.
// It never changes the application's production authentication implementation.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {mkdir, mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {GoogleAuth, OAuth2Client} from 'google-auth-library';
import {GoogleGenAI} from '@google/genai';
import {Firestore} from '@google-cloud/firestore';
import {createApp} from '../backend/src/app.js';
import {readConfig} from '../backend/src/config.js';
import {ProjectStore} from '../backend/src/services/projects.js';
import {GeminiService} from '../backend/src/services/gemini.js';

if (process.env.ROOMWISE_LIVE_TESTS !== '1') throw new Error('Set ROOMWISE_LIVE_TESTS=1 with authorization for four model calls and disposable Firestore test records.');
const config = readConfig(), credentialMode = process.env.ROOMWISE_TEST_CREDENTIALS || 'adc';
assert.ok(['adc', 'gcloud'].includes(credentialMode), 'Credential mode must be adc or gcloud.');
assert.equal(config.firebase.projectId, 'roomwise-cs651-lcho');
assert.equal(config.model.project, config.firebase.projectId);
assert.ok(config.databaseEnabled && config.model.enabled);
let authClient;
if (credentialMode === 'gcloud') {
  authClient = new OAuth2Client();
  authClient.setCredentials({access_token: execFileSync('gcloud', ['auth', 'print-access-token', ...(process.env.ROOMWISE_TEST_ACCOUNT ? ['--account=' + process.env.ROOMWISE_TEST_ACCOUNT] : [])], {encoding: 'utf8'}).trim(), expiry_date: Date.now() + 3000000});
} else {
  try {
    authClient = await new GoogleAuth({scopes: ['https://www.googleapis.com/auth/cloud-platform']}).getClient();
    await authClient.getAccessToken(); // Fail before any paid inference if local ADC is expired.
  } catch {
    // OAuth errors may contain request details. Report a fixed diagnostic instead.
    throw new Error('LOCAL_ADC_UNAVAILABLE: Refresh Application Default Credentials with your permitted student account before running this test.');
  }
}
const db = new Firestore({projectId: config.firebase.projectId, authClient});
const store = credentialMode === 'adc' ? new ProjectStore(config) : new ProjectStore(config, {db});
const model = credentialMode === 'adc' ? new GeminiService(config) : new GeminiService(config, {client: new GoogleGenAI({vertexai: true, project: config.model.project, location: config.model.location, googleAuthOptions: {authClient}})});
const owner = `http-integration-${randomUUID()}`, foreign = `http-integration-${randomUUID()}`;
const identities = new Map([['test-owner', owner], ['test-foreign', foreign]]);
const photoId = 'PhotosPicker_' + 'OpaqueMediaId_'.repeat(13), sessionId = randomUUID();
const image = await readFile('frontend/public/images/sample-room.png');
const instance = createApp({config, projectStore: store, modelService: model,
  verifyToken: async token => {if (!identities.has(token)) throw new Error('Unknown test identity'); return {uid: identities.get(token)};},
  photosService: {image: async (uid, selection, id) => {assert.equal(uid, owner); assert.equal(selection, sessionId); assert.equal(id, photoId); return {bytes: image, mimeType: 'image/png'};}},
});
const server = instance.app.listen(0, '127.0.0.1'); await once(server, 'listening');
const base = `http://127.0.0.1:${server.address().port}`;
const temp = await mkdtemp(join(tmpdir(), 'roomwise-http-'));
const evidence = {time: new Date().toISOString(), credentialMode, productionAdcClients: credentialMode === 'adc', model: config.model.name,
  scope: 'Loopback Express integration; synthetic verified identities and selected-photo fixture; real encoded audio, Gemini and Firestore. Not live Google OAuth or physical microphone evidence.', results: []};
async function request(path, options = {}, identity = 'test-owner', expected = 200) {
  const response = await fetch(base + path, {...options, headers: {Authorization: `Bearer ${identity}`, ...options.headers}, signal: AbortSignal.timeout(115000)});
  const body = response.status === 204 ? null : await response.json();
  assert.equal(response.status, expected, `${path}: HTTP ${response.status}, ${body?.error?.code || ''}`);
  return body;
}
const json = (method, body) => ({method, headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
try {
  const wav = join(temp, 'brief.aiff');
  execFileSync('say', ['-o', wav, 'Keep my desk and chair. Make more walking space. My room is four meters wide and four meters deep.'], {timeout: 30000});
  for (const [format, codec, mime] of [['webm', 'libopus', 'audio/webm'], ['mp4', 'aac', 'audio/mp4']]) {
    const bytes = execFileSync('ffmpeg', ['-v', 'error', '-i', wav, '-c:a', codec, ...(format === 'mp4' ? ['-movflags', 'frag_keyframe+empty_moov'] : []), '-f', format, 'pipe:1'], {timeout: 15000, maxBuffer: 2 * 1024 * 1024});
    const form = new FormData();
    form.append('metadata', JSON.stringify({photoSelection: {sessionId, itemIds: [photoId]}, audio: {durationMs: 8000}}));
    form.append('audio', new Blob([bytes], {type: mime}), `brief.${format}`);
    const started = Date.now(), {analysis} = await request('/api/analyses', {method: 'POST', body: form}, 'test-owner', 201);
    assert.equal(analysis.status, 'completed'); assert.match(analysis.audio.transcript, /desk/i);
    assert.ok(analysis.photo.furniture.length); assert.ok(analysis.audio.goals.length);
    assert.ok(analysis.photo.furniture.every(item => item.sourcePhotoIds.every(id => id === photoId)));
    assert.equal((await request(`/api/analyses/${analysis.id}`)).analysis.id, analysis.id);
    await request(`/api/analyses/${analysis.id}`, {}, 'test-foreign', 404);
    const draft = {name: `Disposable ${format} HTTP verification`, room: {width: 4, depth: 4},
      items: [{id: 'desk', name: 'Desk', x: 1, y: 1, width: 1, depth: .5, angle: 0, color: '#123456'}],
      review: {analysisId: analysis.id, inventory: analysis.photo.furniture, audio: analysis.audio, geometry: {width: 4, depth: 4, confirmed: true, door: {x: 0, y: 0, width: .9, depth: .2, confirmed: true}}}};
    const {project} = await request('/api/projects', json('POST', draft), 'test-owner', 201);
    const reopened = (await request(`/api/projects/${project.id}`)).project;
    assert.equal(reopened.review.analysisId, analysis.id);
    assert.equal(reopened.review.audio.transcript, analysis.audio.transcript);
    const original = await store.project(owner, project.id).collection('analyses').doc(analysis.id).get();
    assert.equal(original.data().audio.transcript, analysis.audio.transcript);
    await request(`/api/projects/${project.id}`, {}, 'test-foreign', 404);
    await request(`/api/projects/${project.id}`, json('PATCH', {...draft, name: 'Unauthorized'}), 'test-foreign', 404);
    await request(`/api/projects/${project.id}`, {method: 'DELETE'}, 'test-foreign', 404);
    const edited = {...draft, review: {...draft.review, audio: {...analysis.audio, transcript: 'Reviewed correction'}}};
    await request(`/api/projects/${project.id}`, json('PATCH', edited));
    assert.equal((await store.project(owner, project.id).collection('analyses').doc(analysis.id).get()).data().audio.transcript, analysis.audio.transcript);
    await request(`/api/projects/${project.id}`, {method: 'DELETE'}, 'test-owner', 204);
    await request(`/api/projects/${project.id}`, {}, 'test-owner', 404);
    assert.ok((await store.project(owner, project.id).collection('analyses').get()).empty);
    const result = {format, analysisCompleted: true, furnitureCount: analysis.photo.furniture.length, goalCount: analysis.audio.goals.length, analysisAndReviewedProjectPersisted: true, originalPreserved: true, foreignAccountRejected: true, projectDeletedWithChildren: true, durationMs: Date.now() - started};
    evidence.results.push(result); console.log(JSON.stringify(result));
  }
} finally {
  instance.close(); await new Promise(resolve => server.close(resolve));
  // Cleanup is independent so one denied cloud operation cannot strand temp files
  // or keep another Firestore client alive. Never touch any non-test owner path.
  const cleanup = await Promise.allSettled([db.recursiveDelete(db.collection('users').doc(owner)), db.recursiveDelete(db.collection('users').doc(foreign)), rm(temp, {recursive: true, force: true})]);
  evidence.cleanupSucceeded = cleanup.every(result => result.status === 'fulfilled');
  await Promise.allSettled([db.terminate(), ...(store.database && store.database !== db ? [store.database.terminate()] : [])]);
  await mkdir('output/local-verification', {recursive: true});
  await writeFile(`output/local-verification/http-${credentialMode}.json`, JSON.stringify(evidence, null, 2) + '\n');
  if (!evidence.cleanupSucceeded) {console.error('Disposable test-record cleanup did not finish; no other records were touched.'); process.exitCode = 1;}
}
