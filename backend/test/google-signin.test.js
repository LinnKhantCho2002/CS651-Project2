import {test} from 'node:test';
import assert from 'node:assert/strict';
import {GoogleSignInService} from '../src/services/google-signin.js';
import {readConfig} from '../src/config.js';
const config = readConfig({GOOGLE_SIGN_IN_CLIENT_ID: 'test-client', GOOGLE_SIGN_IN_CLIENT_SECRET: 'test-secret'});
function fixture(t) {
  let now = 1000, lastRequest, wrongNonce = false;
  const client = {
    generateCodeVerifierAsync: async () => ({codeVerifier: 'test-verifier', codeChallenge: 'test-challenge'}),
    generateAuthUrl: options => {lastRequest = options; return 'https://accounts.google.com/o/oauth2/v2/auth';},
    getToken: async ({codeVerifier}) => {assert.equal(codeVerifier, 'test-verifier'); return {tokens: {id_token: 'test-google-id-token'}};},
    verifyIdToken: async ({audience}) => {assert.equal(audience, 'test-client'); return {getPayload: () => ({nonce: wrongNonce ? 'forged' : lastRequest.nonce})};},
  };
  const service = new GoogleSignInService(config, {now: () => now, clientFactory: () => client});
  t.after(() => service.close());
  return {service, pending: () => lastRequest, advance: ms => {now += ms;}, forgeNonce: () => {wrongNonce = true;}};
}
test('sign-in uses identity scopes only and a browser-bound single-use credential ticket', async t => {
  const {service, pending} = fixture(t), started = await service.start();
  const log = t.mock.method(console, 'log', () => {});
  assert.deepEqual(pending().scope, ['openid', 'email', 'profile']);
  assert.equal(pending().code_challenge_method, 'S256');
  await assert.rejects(service.callback({state: pending().state, browserNonce: 'forged', code: 'test'}), {code: 'INVALID_SIGN_IN_STATE'});
  const result = await service.callback({state: pending().state, browserNonce: started.browserNonce, code: 'test', requestId: 'request-test'});
  assert.equal(result.status, 'complete'); assert.equal('idToken' in result, false);
  assert.deepEqual(service.consume(result.ticket), {idToken: 'test-google-id-token'});
  assert.throws(() => service.consume(result.ticket), {code: 'SIGN_IN_TICKET_EXPIRED'});
  await assert.rejects(service.callback({state: pending().state, browserNonce: started.browserNonce, code: 'test'}), {code: 'INVALID_SIGN_IN_STATE'});
  assert.equal(log.mock.callCount(), 1);
  const {durationMs, ...fields} = JSON.parse(log.mock.calls[0].arguments[0]);
  assert.ok(durationMs >= 0);
  assert.deepEqual(fields, {severity: 'INFO', event: 'external_api', provider: 'google_sign_in',
    operation: 'oauth_token_exchange', requestId: 'request-test', outcome: 'completed'});
});
test('canceled, expired, and nonce-mismatched sign-ins cannot create usable credentials', async t => {
  const {service, pending, advance, forgeNonce} = fixture(t);
  let started = await service.start();
  assert.deepEqual(await service.callback({state: pending().state, browserNonce: started.browserNonce, error: 'access_denied'}), {status: 'canceled'});
  started = await service.start(); advance(10 * 60_000 + 1);
  await assert.rejects(service.callback({state: pending().state, browserNonce: started.browserNonce, code: 'test'}), {code: 'INVALID_SIGN_IN_STATE'});
  started = await service.start(); forgeNonce();
  await assert.rejects(service.callback({state: pending().state, browserNonce: started.browserNonce, code: 'test'}), {code: 'GOOGLE_SIGN_IN_FAILED'});
  assert.equal(service.tickets.size, 0);
});
test('unused sign-in tickets expire even when the browser never redeems them', async t => {
  const {service, pending, advance} = fixture(t), started = await service.start();
  const {ticket} = await service.callback({state: pending().state, browserNonce: started.browserNonce, code: 'test'});
  advance(60_001);
  assert.throws(() => service.consume(ticket), {code: 'SIGN_IN_TICKET_EXPIRED'});
});
