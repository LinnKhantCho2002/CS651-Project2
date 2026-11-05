// Explicit opt-in only. Uses the currently authorized gcloud identity; never stores tokens.
// Writes and removes only randomly named test-owner documents created by this run.
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {writeFile, mkdir, readFile, rm} from 'node:fs/promises';
import {Firestore} from '@google-cloud/firestore';
import {OAuth2Client} from 'google-auth-library';
import {GoogleGenAI} from '@google/genai';
import {ProjectStore} from '../backend/src/services/projects.js';
import {GeminiService} from '../backend/src/services/gemini.js';
import {readConfig} from '../backend/src/config.js';
import {validateAudio} from '../backend/src/services/media.js';
if (process.env.ROOMWISE_LIVE_TESTS !== '1') throw new Error('Set ROOMWISE_LIVE_TESTS=1 only with authorization for live Firestore and two model calls.');
const projectId = 'roomwise-cs651-lcho';
const token = () => execFileSync('gcloud', ['auth', 'print-access-token', '--account=lcho@horizon.csueastbay.edu'], {encoding: 'utf8'}).trim();
const authClient = new OAuth2Client(); authClient.setCredentials({access_token: token(), expiry_date: Date.now() + 3000000});
const db = new Firestore({projectId, authClient}), config = readConfig({FIRESTORE_ENABLED: 'true', GEMINI_ENABLED: 'true', FIREBASE_PROJECT_ID: projectId});
const store = new ProjectStore(config, {db}), alice = `integration-test-${randomUUID()}`, bob = `integration-test-${randomUUID()}`;
const evidence = {time: new Date().toISOString(), projectId, syntheticOwners: true, database: {}, model: {}};
try {
  const draft = {name: 'Disposable integration room', room: {width: 4, depth: 4}, items: [{id: 'desk', name: 'Desk', x: 1, y: 1, width: 1, depth: .5, angle: 0, color: '#123456'}], review: null};
  const project = await store.save(alice, null, draft);
  assert.equal((await store.list(alice))[0].id, project.id); assert.deepEqual(await store.list(bob), []);
  for (const action of [() => store.get(bob, project.id), () => store.save(bob, project.id, draft), () => store.remove(bob, project.id)]) await assert.rejects(action(), error => error.status === 404);
  evidence.database.createListOwnerIsolation = true;
  const id = randomUUID(), analysis = {id, status: 'completed', photo: {furniture: [], uncertainties: ['Test only']}, audio: {transcript: 'Keep the desk', goals: ['Walking space'], retain: ['desk'], changes: [], priorities: [], measurements: []}, model: 'test', createdAt: new Date().toISOString()};
  await store.saveAnalysis(alice, analysis);
  await assert.rejects(store.getAnalysis(bob, id), error => error.status === 404);
  const geometry = {width: 4, depth: 4, confirmed: true, door: {x: 0, y: 0, width: .9, depth: .2, confirmed: true}};
  const updated = await store.save(alice, project.id, {...draft, review: {analysisId: id, inventory: [], audio: {...analysis.audio, transcript: 'Corrected transcript'}, geometry}});
  assert.equal(updated.review.audio.transcript, 'Corrected transcript');
  assert.equal((await store.project(alice, project.id).collection('analyses').doc(id).get()).data().audio.transcript, 'Keep the desk');
  assert.equal((await store.owner(alice).collection('analyses').doc(id).get()).exists, false);
  await store.save(alice, project.id, {...draft, name: 'Updated room', review: updated.review});
  await assert.rejects(store.save(bob, null, {...draft, review: updated.review}), error => error.status === 409);
  evidence.database.immutableOriginalAndCorrections = true;
  await store.remove(alice, project.id);
  assert.equal((await store.project(alice, project.id).collection('analyses').get()).empty, true);
  await assert.rejects(store.get(alice, project.id), error => error.status === 404);
  evidence.database.updateAndRecursiveDelete = true;
  if (process.env.ROOMWISE_MODEL_TESTS === '1') {
    const authClient = new OAuth2Client(); authClient.setCredentials({access_token: token(), expiry_date: Date.now() + 3000000});
    const client = new GoogleGenAI({vertexai: true, project: projectId, location: 'global', googleAuthOptions: {authClient}});
    const generate = client.models.generateContent.bind(client.models);
    client.models.generateContent = async request => {try {return await generate(request);} catch (error) {console.error('Provider test diagnostic:', error.status, error.message); throw error;}};
    const model = new GeminiService(config, {client});
    // The existing illustrative room graphic is only a provider smoke-test image, not a real user's photo.
    const png = await readFile('frontend/public/images/sample-room.png');
    const photo = await model.photo([{id: 'smoke-image', bytes: png, mimeType: 'image/png'}], AbortSignal.timeout(50000), 'authorized-live-smoke');
    assert.ok(Array.isArray(photo.furniture)); evidence.model.photo = {completed: true, image: 'existing-generated-sample-room', furnitureCount: photo.furniture.length};
    const wav = '/tmp/roomwise-smoke-voice.aiff';
    execFileSync('say', ['-o', wav, 'Keep my desk and chair. I want more open walking space. My room is four meters wide and four meters deep.']);
    const bytes = execFileSync('ffmpeg', ['-v', 'error', '-i', wav, '-c:a', 'libopus', '-f', 'webm', 'pipe:1']);
    const audio = await validateAudio({buffer: bytes});
    const voice = await model.audio(audio, AbortSignal.timeout(50000), 'authorized-live-smoke');
    assert.match(voice.transcript, /desk/i); assert.ok(voice.retain.length); evidence.model.audio = {completed: true, source: 'generated-test-speech', goalCount: voice.goals.length, durationMs: audio.durationMs};
  }
} finally {
  await db.recursiveDelete(db.collection('users').doc(alice)); await db.recursiveDelete(db.collection('users').doc(bob));
  await db.terminate(); await rm('/tmp/roomwise-smoke-voice.aiff', {force: true});
  await mkdir('output/sprint-2/integration', {recursive: true});
  await writeFile(`output/sprint-2/integration/${process.env.ROOMWISE_MODEL_TESTS === '1' ? 'live-services' : 'live-database'}.json`, JSON.stringify(evidence, null, 2) + '\n');
  console.log(JSON.stringify(evidence));
}
