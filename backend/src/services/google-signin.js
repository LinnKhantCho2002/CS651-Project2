import {randomBytes, createHash} from 'node:crypto';
import {OAuth2Client} from 'google-auth-library';
import {ApiError} from '../errors.js';
import {logExternalCall} from './telemetry.js';
const random = () => randomBytes(32).toString('hex');
const digest = value => createHash('sha256').update(value).digest('hex');

// Firebase's independent-provider sign-in option avoids popup/third-party storage
// dependencies. Only a browser-bound, one-use ticket crosses the redirect.
export class GoogleSignInService {
  constructor(config, {now = Date.now, clientFactory} = {}) {
    this.config = config; this.now = now;
    this.clientFactory = clientFactory || (() => new OAuth2Client(config.googleSignIn.clientId, config.googleSignIn.clientSecret, config.googleSignIn.redirectUri));
    this.states = new Map(); this.tickets = new Map();
    this.timer = setInterval(() => this.sweep(), 60_000); this.timer.unref();
  }
  sweep() {
    for (const [id, item] of this.states) if (item.expiresAt <= this.now()) this.states.delete(id);
    for (const [id, item] of this.tickets) if (item.expiresAt <= this.now()) this.tickets.delete(id);
  }
  close() {clearInterval(this.timer); this.states.clear(); this.tickets.clear();}
  async start() {
    if (!this.config.signInConfigured) throw new ApiError(503, 'GOOGLE_SIGN_IN_NOT_CONFIGURED', 'Full-page Google sign-in needs server configuration.');
    this.sweep();
    if (this.states.size >= 1000) throw new ApiError(429, 'TOO_MANY_REQUESTS', 'Try signing in again shortly.');
    const state = random(), browserNonce = random(), oidcNonce = random(), client = this.clientFactory();
    const {codeVerifier, codeChallenge} = await client.generateCodeVerifierAsync();
    this.states.set(state, {browserNonceHash: digest(browserNonce), oidcNonce, codeVerifier, expiresAt: this.now() + 10 * 60_000});
    const authorizationUrl = client.generateAuthUrl({scope: ['openid', 'email', 'profile'], state, nonce: oidcNonce, access_type: 'online', prompt: 'select_account', code_challenge: codeChallenge, code_challenge_method: 'S256'});
    return {authorizationUrl, browserNonce};
  }
  async callback({state, browserNonce, code, error, requestId}) {
    const pending = typeof state === 'string' && this.states.get(state);
    if (!pending || pending.expiresAt <= this.now() || !browserNonce || digest(browserNonce) !== pending.browserNonceHash) throw new ApiError(400, 'INVALID_SIGN_IN_STATE', 'This sign-in expired. Please start again.');
    this.states.delete(state);
    if (error) return {status: 'canceled'};
    if (typeof code !== 'string' || !code) throw new ApiError(400, 'MISSING_SIGN_IN_CODE', 'Google did not return a sign-in code.');
    try {
      const client = this.clientFactory();
      const {tokens} = await logExternalCall('google_sign_in', 'oauth_token_exchange', requestId,
        () => client.getToken({code, codeVerifier: pending.codeVerifier}));
      if (!tokens.id_token) throw new Error('Missing identity token');
      const verified = await client.verifyIdToken({idToken: tokens.id_token, audience: this.config.googleSignIn.clientId});
      if (verified.getPayload()?.nonce !== pending.oidcNonce) throw new Error('Invalid identity nonce');
      const ticket = random();
      this.tickets.set(digest(ticket), {idToken: tokens.id_token, expiresAt: this.now() + 60_000});
      return {status: 'complete', ticket};
    } catch {throw new ApiError(502, 'GOOGLE_SIGN_IN_FAILED', 'Google sign-in could not be completed. Please try again.');}
  }
  consume(ticket) {
    const key = typeof ticket === 'string' ? digest(ticket) : '', credential = this.tickets.get(key);
    this.tickets.delete(key);
    if (!credential || credential.expiresAt <= this.now()) throw new ApiError(401, 'SIGN_IN_TICKET_EXPIRED', 'Your sign-in expired. Please sign in again.');
    return {idToken: credential.idToken};
  }
}
