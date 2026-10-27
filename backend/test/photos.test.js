import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PhotosService} from '../src/services/photos.js';
import {readConfig} from '../src/config.js';
const config = readConfig({GOOGLE_PHOTOS_CLIENT_ID: 'test-client', GOOGLE_PHOTOS_CLIENT_SECRET: 'test-secret'});
const photo = {id: 'photo-1', type: 'PHOTO', mediaFile: {baseUrl: 'https://lh3.googleusercontent.com/test', mimeType: 'image/png', filename: 'room.png'}};
const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jX1cAAAAASUVORK5CYII=', 'base64');
const json = value => new Response(JSON.stringify(value), {headers: {'content-type': 'application/json'}});
function fixture(t, responder) {
  const calls = []; let now = 1_800_000_000_000;
  const service = new PhotosService(config, {now: () => now, fetchImpl: async (url, options) => {
    calls.push({url, options}); assert.equal(options.headers.Authorization, 'Bearer test-access-token'); assert.equal(options.redirect, 'error');
    return responder(url, options);
  }});
  service.connections.set('alice', {client: {getAccessToken: async () => ({token: 'test-access-token'})}, expiresAt: now + 3_600_000});
  t.after(() => service.close());
  return {service, calls, advance: ms => {now += ms;}};
}
function flow(url, options) {
  if (url.endsWith('/sessions') && options.method === 'POST') return json({id: 'session-1', pickerUri: 'https://photos.google.com/picker/test', pollingConfig: {pollInterval: '2s', timeoutIn: '300s'}});
  if (url.includes('mediaItems?')) return json({mediaItems: [photo, {id: 'video', type: 'VIDEO', mediaFile: {mimeType: 'video/mp4'}}]});
  if (url.includes('googleusercontent.com')) return new Response(bytes, {headers: {'content-type': 'image/png'}});
  if (options.method === 'DELETE') return json({});
  return json({mediaItemsSet: true});
}
test('Picker flow scopes data to the owner, filters video, retrieves actual bytes and cleans up', async t => {
  const {service, calls} = fixture(t, flow);
  const session = await service.createSession('alice');
  assert.equal(session.pollIntervalMs, 2000);
  await assert.rejects(service.poll('bob', session.id), {code: 'SESSION_NOT_FOUND'});
  await assert.rejects(service.list('alice', session.id), {code: 'SELECTION_PENDING'});
  assert.equal((await service.poll('alice', session.id)).mediaItemsSet, true);
  const listed = await service.list('alice', session.id);
  assert.deepEqual(listed.items, [{id: photo.id, filename: 'room.png', mimeType: 'image/png'}]);
  assert.equal(JSON.stringify(listed).includes('baseUrl'), false);
  await assert.rejects(service.image('bob', session.id, photo.id), {code: 'SESSION_NOT_FOUND'});
  await assert.rejects(service.image('alice', session.id, 'unselected'), {code: 'PHOTO_NOT_FOUND'});
  const image = await service.image('alice', session.id, photo.id);
  assert.equal(image.mimeType, 'image/png'); assert.deepEqual(image.bytes, bytes);
  assert.ok(calls.some(call => call.url.endsWith('=w1600-h1600')));
  await service.remove('alice', session.id);
  assert.throws(() => service.ownedSession('alice', session.id), {code: 'SESSION_NOT_FOUND'});
});
test('poll interval, timeout and permission denial remain recoverable', async t => {
  const {service, calls, advance} = fixture(t, (url, options) => options.method === 'POST' ? flow(url, options) : json({mediaItemsSet: false, pollingConfig: {pollInterval: '5s', timeoutIn: '10s'}}));
  await service.createSession('alice'); await service.poll('alice', 'session-1');
  const count = calls.length;
  await service.poll('alice', 'session-1'); assert.equal(calls.length, count);
  advance(5001); await service.poll('alice', 'session-1'); assert.equal(calls.length, count + 1);
  advance(6000); assert.throws(() => service.ownedSession('alice', 'session-1'), {code: 'SESSION_NOT_FOUND'});
  service.fetch = async () => new Response('{}', {status: 403});
  await assert.rejects(service.createSession('alice'), {code: 'PHOTOS_PERMISSION_DENIED'});
  assert.equal(service.status('alice').connected, false);
});
test('image downloads reject untrusted URLs and excessive or non-image responses', async t => {
  const {service} = fixture(t, flow);
  await service.createSession('alice'); await service.poll('alice', 'session-1'); await service.list('alice', 'session-1');
  const item = service.sessions.get('session-1').items.get(photo.id);
  item.mediaFile = {...item.mediaFile, baseUrl: 'https://attacker.example/steal'};
  await assert.rejects(service.image('alice', 'session-1', photo.id), {code: 'INVALID_MEDIA_URL'});
  item.mediaFile.baseUrl = photo.mediaFile.baseUrl;
  service.fetch = async () => new Response('not an image', {headers: {'content-type': 'text/html'}});
  await assert.rejects(service.image('alice', 'session-1', photo.id), {code: 'UNSUPPORTED_IMAGE'});
  service.fetch = async () => new Response('x', {headers: {'content-type': 'image/png', 'content-length': String(13 * 1024 * 1024)}});
  await assert.rejects(service.image('alice', 'session-1', photo.id), {code: 'PHOTO_TOO_LARGE'});
});
test('OAuth uses PKCE and a browser nonce; canceled state is one-use and expires', async t => {
  const service = new PhotosService(config); t.after(() => service.close());
  const {authorizationUrl, nonce} = await service.authorize('alice'), url = new URL(authorizationUrl), state = url.searchParams.get('state');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('scope'), 'https://www.googleapis.com/auth/photospicker.mediaitems.readonly');
  await assert.rejects(service.callback({state, nonce: 'forged', error: 'access_denied'}), {code: 'INVALID_OAUTH_STATE'});
  assert.equal(await service.callback({state, nonce, error: 'access_denied'}), 'canceled');
  await assert.rejects(service.callback({state, nonce, error: 'access_denied'}), {code: 'INVALID_OAUTH_STATE'});
  const second = await service.authorize('alice'), otherState = new URL(second.authorizationUrl).searchParams.get('state');
  service.states.get(otherState).expiresAt = Date.now() - 1;
  await assert.rejects(service.callback({state: otherState, nonce: second.nonce, code: 'not-used'}), {code: 'INVALID_OAUTH_STATE'});
});
test('disconnect removes all user state without touching another account', async t => {
  const {service} = fixture(t, flow);
  await service.createSession('alice'); service.connections.set('bob', {expiresAt: Infinity});
  await service.authorize('alice'); await service.disconnect('alice');
  assert.equal(service.connections.has('alice'), false); assert.equal(service.connections.has('bob'), true);
  assert.equal(service.sessions.size, 0); assert.equal(service.states.size, 0);
});
