import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createApp} from '../src/app.js';
import {readConfig} from '../src/config.js';
import {ApiError} from '../src/errors.js';

async function fixture(t, options = {}) {
  const config = readConfig({});
  const instance = createApp({config, verifyToken: async token => {
    if (token === 'alice') return {uid: 'alice', email: 'alice@example.test'};
    if (token === 'bob') return {uid: 'bob', email: 'bob@example.test'};
    if (token === 'admin') return {uid: 'admin', admin: true};
    throw new Error('invalid token');
  }, ...options});
  const server = instance.app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => {instance.close(); await new Promise(resolve => server.close(resolve));});
  return (path, options = {}) => fetch(`http://127.0.0.1:${server.address().port}${path}`, options);
}
test('health/config are public; config exposes no server secrets', async t => {
  const request = await fixture(t);
  assert.equal((await request('/api/health')).status, 200);
  const response = await request('/api/config');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), {firebase: null, photosConfigured: false, signInConfigured: false, analyticsMeasurementId: null});
  for (const path of ['/.env', '/backend/src/server.js', '/package-lock.json']) assert.equal((await request(path)).status, 404);
});
test('provider exchange failure returns the recoverable app flow without exposing provider details', async t => {
  const request = await fixture(t, {photosService: {callback: async () => {throw new ApiError(502, 'PHOTOS_CONSENT_FAILED', 'Private provider details');}}});
  const response = await request('/api/photos/oauth/callback?state=test&code=test', {redirect: 'manual'});
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/app.html?photos=failed#editor');
  assert.equal((await response.text()).includes('Private provider details'), false);
});
test('protected routes reject missing/invalid tokens and use verified identity', async t => {
  const request = await fixture(t);
  for (const headers of [{}, {Authorization: 'Bearer invalid'}, {Authorization: 'Bearer alice extra'}]) assert.equal((await request('/api/me', {headers})).status, 401);
  for (const uid of ['alice', 'bob']) {
    const response = await request('/api/me?uid=someone-else', {headers: {Authorization: `Bearer ${uid}`}});
    assert.equal((await response.json()).user.uid, uid);
  }
  assert.equal((await request('/api/admin/customers', {headers: {Authorization: 'Bearer alice'}})).status, 403);
  assert.equal((await request('/api/admin/customers', {headers: {Authorization: 'Bearer admin'}})).status, 501);
});
test('analytics reports authorize team Google identities, the legacy UID and admins', async t => {
  const teamClaims = {
    'viewer-one': {uid: 'one', email: 'ONE@example.test', email_verified: true, firebase: {sign_in_provider: 'google.com'}},
    'viewer-two': {uid: 'two', email: 'two@example.test', email_verified: true, firebase: {sign_in_provider: 'google.com'}},
    'unverified': {uid: 'unverified', email: 'one@example.test', email_verified: false, firebase: {sign_in_provider: 'google.com'}},
    'other-provider': {uid: 'other', email: 'one@example.test', email_verified: true, firebase: {sign_in_provider: 'password'}},
    'unlisted-google': {uid: 'unlisted', email: 'unlisted@example.test', email_verified: true, firebase: {sign_in_provider: 'google.com'}},
    alice: {uid: 'alice'},
    admin: {uid: 'admin', admin: true},
  };
  const ranges = [];
  const request = await fixture(t, {
    config: readConfig({ANALYTICS_DASHBOARD_ENABLED: 'true', ANALYTICS_VIEWER_UID: 'alice',
      ANALYTICS_VIEWER_EMAILS: ' One@Example.test, two@example.test, '}),
    verifyToken: async token => teamClaims[token],
    analyticsService: {report: async days => {ranges.push(days); return {days};}},
  });
  const headers = uid => ({Authorization: `Bearer ${uid}`});
  assert.equal((await request('/api/analytics')).status, 401);
  for (const token of ['unverified', 'other-provider', 'unlisted-google']) {
    assert.equal((await request('/api/analytics?uid=alice', {headers: headers(token)})).status, 403);
    assert.equal((await (await request('/api/me', {headers: headers(token)})).json()).analytics, undefined);
  }
  assert.equal((await request('/api/analytics?days=7&days=30', {headers: headers('alice')})).status, 400);
  assert.deepEqual(ranges, []);
  const report = await request('/api/analytics?days=30', {headers: headers('alice')});
  assert.equal(report.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await report.json(), {days: 30});
  assert.deepEqual(await (await request('/api/analytics', {headers: headers('admin')})).json(), {days: 7});
  assert.equal((await (await request('/api/me', {headers: headers('alice')})).json()).analytics, true);
  for (const token of ['viewer-one', 'viewer-two']) {
    assert.equal((await request('/api/analytics', {headers: headers(token)})).status, 200);
    const session = await (await request('/api/me', {headers: headers(token)})).json();
    assert.equal(session.analytics, true);
    assert.equal(session.user.admin, false);
    assert.equal((await request('/api/admin/customers', {headers: headers(token)})).status, 403);
  }
});
test('unconfigured Photos fails explicitly and later features are not reported as working', async t => {
  const request = await fixture(t), headers = {Authorization: 'Bearer alice'};
  const response = await request('/api/photos/oauth/start', {method: 'POST', headers});
  assert.equal(response.status, 503); assert.equal((await response.json()).error.code, 'PHOTOS_NOT_CONFIGURED');
  assert.equal((await request('/api/plans', {headers})).status, 501);
  assert.equal((await request('/api/photos/oauth/callback?state=forged&code=forged')).status, 400);
  assert.equal((await request('/api/photos/sessions', {method: 'POST', headers: {...headers, Origin: 'https://attacker.example'}})).status, 403);
});
test('Google sign-in hands the browser a short-lived HttpOnly ticket and returns the credential only by no-store POST', async t => {
  let consumed = false;
  const request = await fixture(t, {signInService: {
    start: async () => ({authorizationUrl: 'https://accounts.google.com/test', browserNonce: 'browser-nonce'}),
    callback: async ({browserNonce}) => {assert.equal(browserNonce, 'browser-nonce'); return {status: 'complete', ticket: 'single-use-ticket'};},
    consume: ticket => {
      if (ticket !== 'single-use-ticket' || consumed) throw new ApiError(401, 'SIGN_IN_TICKET_EXPIRED', 'Expired');
      consumed = true; return {idToken: 'test-google-credential'};
    },
  }});
  let response = await request('/api/auth/start', {method: 'POST'});
  assert.match(response.headers.get('set-cookie'), /HttpOnly/);
  assert.match(response.headers.get('set-cookie'), /Path=\/api\/auth\/callback/);
  response = await request('/api/auth/callback?state=test&code=test', {headers: {Cookie: 'rw_signin_nonce=browser-nonce'}, redirect: 'manual'});
  assert.equal(response.status, 303); assert.equal(response.headers.get('location'), '/login.html?signin=complete');
  assert.match(response.headers.get('set-cookie'), /rw_signin_ticket=single-use-ticket/);
  assert.match(response.headers.get('set-cookie'), /SameSite=Strict/);
  assert.equal(response.headers.get('location').includes('test-google-credential'), false);
  response = await request('/api/auth/credential', {method: 'POST', headers: {Cookie: 'rw_signin_ticket=single-use-ticket'}});
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), {idToken: 'test-google-credential'});
  assert.equal((await request('/api/auth/credential', {method: 'POST', headers: {Cookie: 'rw_signin_ticket=single-use-ticket'}})).status, 401);
});
