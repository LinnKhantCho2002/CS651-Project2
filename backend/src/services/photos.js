import {randomBytes, createHash} from 'node:crypto';
import {OAuth2Client} from 'google-auth-library';
import {ApiError} from '../errors.js';
import {logEvent, logExternalCall} from './telemetry.js';

const scope = 'https://www.googleapis.com/auth/photospicker.mediaitems.readonly';
const api = 'https://photospicker.googleapis.com/v1';
const maxBytes = 12 * 1024 * 1024;
const maxPhotos = 12;
const durationMs = (value, fallback) => /^\d+(\.\d+)?s$/.test(value || '') ? Number(value.slice(0, -1)) * 1000 : fallback;
const digest = value => createHash('sha256').update(value).digest('hex');

// Local/single-process prototype only. Never persist OAuth tokens in browser storage.
// Replace this store before using multiple Cloud Run instances or durable connections.
export class PhotosService {
  constructor(config, {fetchImpl = fetch, now = Date.now} = {}) {
    this.config = config; this.fetch = fetchImpl; this.now = now;
    this.connections = new Map(); this.states = new Map(); this.sessions = new Map();
    this.timer = setInterval(() => this.sweep(), 60_000); this.timer.unref();
  }
  close() {clearInterval(this.timer); this.connections.clear(); this.states.clear(); this.sessions.clear();}
  sweep() {
    for (const [id, state] of this.states) if (state.expiresAt < this.now()) this.states.delete(id);
    for (const [uid, connection] of this.connections) if (connection.expiresAt < this.now()) {
      this.connections.delete(uid);
      for (const [id, session] of this.sessions) if (session.uid === uid) this.sessions.delete(id);
    }
    for (const [id, session] of this.sessions) if (session.expiresAt < this.now()) this.sessions.delete(id);
  }
  client() {return new OAuth2Client(this.config.photos.clientId, this.config.photos.clientSecret, this.config.photos.redirectUri);}
  status(uid) {
    this.sweep(); const connection = this.connections.get(uid);
    return {configured: this.config.photosConfigured, connected: Boolean(connection), expiresAt: connection?.expiresAt || null};
  }
  async authorize(uid) {
    if (!this.config.photosConfigured) throw new ApiError(503, 'PHOTOS_NOT_CONFIGURED', 'Google Photos access is not configured yet.');
    this.sweep();
    if (this.states.size >= 1000) throw new ApiError(429, 'TOO_MANY_REQUESTS', 'Try connecting again shortly.');
    const state = randomBytes(32).toString('hex'), nonce = randomBytes(32).toString('hex');
    const {codeVerifier, codeChallenge} = await this.client().generateCodeVerifierAsync();
    this.states.set(state, {uid, nonceHash: digest(nonce), codeVerifier, expiresAt: this.now() + 10 * 60_000});
    return {nonce, authorizationUrl: this.client().generateAuthUrl({scope: [scope], state, access_type: 'online', prompt: 'consent select_account', code_challenge: codeChallenge, code_challenge_method: 'S256'})};
  }
  async callback({state, nonce, code, error, requestId}) {
    const pending = typeof state === 'string' && this.states.get(state);
    if (!pending || pending.expiresAt < this.now() || !nonce || digest(nonce) !== pending.nonceHash) {
      throw new ApiError(400, 'INVALID_OAUTH_STATE', 'The Photos connection expired. Return to Roomwise and try again.');
    }
    this.states.delete(state);
    if (error) return 'canceled';
    if (typeof code !== 'string' || !code) throw new ApiError(400, 'MISSING_OAUTH_CODE', 'Google did not return an authorization code.');
    const client = this.client();
    try {
      const {tokens} = await logExternalCall('google_photos', 'oauth_token_exchange', requestId,
        () => client.getToken({code, codeVerifier: pending.codeVerifier}));
      if (!tokens.access_token || !tokens.scope?.split(' ').includes(scope)) throw new Error('Missing grant');
      await this.disconnect(pending.uid);
      client.setCredentials(tokens);
      this.connections.set(pending.uid, {client, expiresAt: tokens.expiry_date || this.now() + 55 * 60_000});
      return 'connected';
    } catch {throw new ApiError(502, 'PHOTOS_CONSENT_FAILED', 'Google Photos could not be connected. Please try again.');}
  }
  connection(uid) {
    this.sweep(); const connection = this.connections.get(uid);
    if (!connection) throw new ApiError(409, 'PHOTOS_CONNECTION_REQUIRED', 'Connect Google Photos to choose room photos.');
    return connection;
  }
  async request(uid, url, options = {}) {
    const connection = this.connection(uid);
    const started = Date.now(); let outcome = 'failed', response;
    const operation = new URL(url).hostname.endsWith('.googleusercontent.com') ? 'image' : options.method === 'POST' ? 'create_session' : options.method === 'DELETE' ? 'delete_session' : new URL(url).pathname.endsWith('/mediaItems') ? 'list_items' : 'poll_session';
    try {
    try {
      const {token} = await connection.client.getAccessToken();
      response = await this.fetch(url, {...options, headers: {...options.headers, Authorization: `Bearer ${token}`}, signal: AbortSignal.timeout(20_000), redirect: 'error'});
    } catch {throw new ApiError(504, 'PHOTOS_TIMEOUT', 'Google Photos did not respond. Try again.');}
    if (response.status === 401 || response.status === 403) {
      this.connections.delete(uid);
      for (const [id, session] of this.sessions) if (session.uid === uid) this.sessions.delete(id);
      throw new ApiError(403, 'PHOTOS_PERMISSION_DENIED', 'Photos permission expired or was denied. Connect again.');
    }
    if (response.status === 404 || response.status === 410) throw new ApiError(410, 'PHOTOS_SESSION_EXPIRED', 'This selection expired. Choose photos again.');
    if (!response.ok) throw new ApiError(response.status === 429 ? 429 : 502, 'PHOTOS_UNAVAILABLE', 'Google Photos is unavailable. Try again shortly.');
    outcome = 'completed'; return response;
    } finally {logEvent('external_api', {provider: 'google_photos', operation, outcome, status: response?.status || 0, durationMs: Date.now() - started});}
  }
  publicSession(session) {
    return {id: session.id, pickerUri: session.pickerUri, mediaItemsSet: session.mediaItemsSet, pollIntervalMs: session.pollIntervalMs, expiresAt: session.expiresAt};
  }
  async createSession(uid) {
    this.connection(uid);
    if ([...this.sessions.values()].filter(s => s.uid === uid).length >= 3) throw new ApiError(409, 'TOO_MANY_SESSIONS', 'Cancel an existing photo selection before starting another.');
    const response = await this.request(uid, `${api}/sessions`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({pickingConfig: {maxItemCount: String(maxPhotos)}})});
    const data = await response.json();
    const picker = new URL(data.pickerUri);
    if (picker.protocol !== 'https:' || picker.hostname !== 'photos.google.com') throw new ApiError(502, 'INVALID_PICKER_URL', 'Google returned an unexpected picker address.');
    const session = {uid, id: data.id, pickerUri: data.pickerUri, mediaItemsSet: data.mediaItemsSet === true, pollIntervalMs: Math.max(1000, durationMs(data.pollingConfig?.pollInterval, 5000)), expiresAt: Math.min(this.now() + durationMs(data.pollingConfig?.timeoutIn, 10 * 60_000), Date.parse(data.expireTime) || Infinity), nextPollAt: this.now(), items: new Map()};
    this.sessions.set(data.id, session);
    return this.publicSession(session);
  }
  ownedSession(uid, id) {
    this.sweep(); const session = this.sessions.get(id);
    if (!session || session.uid !== uid) throw new ApiError(404, 'SESSION_NOT_FOUND', 'Photo selection was not found. Choose photos again.');
    return session;
  }
  async poll(uid, id) {
    const session = this.ownedSession(uid, id);
    if (session.mediaItemsSet || this.now() < session.nextPollAt) return this.publicSession(session);
    // Reserve the next poll before I/O so concurrent browser requests cannot overpoll.
    session.nextPollAt = this.now() + session.pollIntervalMs;
    const data = await (await this.request(uid, `${api}/sessions/${encodeURIComponent(id)}`)).json();
    session.mediaItemsSet = data.mediaItemsSet === true;
    session.pollIntervalMs = Math.max(1000, durationMs(data.pollingConfig?.pollInterval, session.pollIntervalMs));
    session.nextPollAt = this.now() + session.pollIntervalMs;
    if (data.pollingConfig?.timeoutIn) session.expiresAt = Math.min(session.expiresAt, this.now() + durationMs(data.pollingConfig.timeoutIn, 10 * 60_000));
    return this.publicSession(session);
  }
  async list(uid, id) {
    const session = this.ownedSession(uid, id);
    if (!session.mediaItemsSet) throw new ApiError(409, 'SELECTION_PENDING', 'Finish choosing photos in Google Photos first.');
    const items = new Map(); let pageToken;
    do {
      const query = new URLSearchParams({sessionId: id, pageSize: '100'});
      if (pageToken) query.set('pageToken', pageToken);
      const data = await (await this.request(uid, `${api}/mediaItems?${query}`)).json();
      for (const item of data.mediaItems || []) {
        if (item.type !== 'PHOTO' || !item.mediaFile?.mimeType?.startsWith('image/')) continue;
        if (items.size >= maxPhotos) break;
        items.set(item.id, item);
      }
      pageToken = data.nextPageToken;
    } while (pageToken && items.size < maxPhotos);
    session.items = items;
    return {items: [...items.values()].map(item => ({id: item.id, filename: item.mediaFile.filename || 'Room photo', mimeType: item.mediaFile.mimeType})), maxPhotos};
  }
  async image(uid, id, itemId) {
    const session = this.ownedSession(uid, id), item = session.items.get(itemId);
    if (!item) throw new ApiError(404, 'PHOTO_NOT_FOUND', 'This photo is not part of your selection.');
    const url = new URL(item.mediaFile.baseUrl);
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.googleusercontent.com') || url.port || url.username || url.password) throw new ApiError(502, 'INVALID_MEDIA_URL', 'Google returned an unexpected media address.');
    const response = await this.request(uid, `${url.href}=w1600-h1600`);
    const mimeType = response.headers.get('content-type')?.split(';')[0];
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'image/avif'].includes(mimeType)) {
      await response.body?.cancel(); throw new ApiError(415, 'UNSUPPORTED_IMAGE', 'The selected item is not a supported photo.');
    }
    if (Number(response.headers.get('content-length')) > maxBytes) {
      await response.body?.cancel(); throw new ApiError(413, 'PHOTO_TOO_LARGE', 'Choose a photo smaller than 12 MB.');
    }
    const reader = response.body.getReader(), chunks = []; let total = 0;
    try {
      for (;;) {
        const {done, value} = await reader.read(); if (done) break;
        total += value.byteLength;
        if (total > maxBytes) throw new ApiError(413, 'PHOTO_TOO_LARGE', 'Choose a photo smaller than 12 MB.');
        chunks.push(Buffer.from(value));
      }
    } finally {await reader.cancel().catch(() => {});}
    if (!total) throw new ApiError(502, 'EMPTY_PHOTO', 'Google returned an empty photo. Choose it again.');
    return {bytes: Buffer.concat(chunks), mimeType};
  }
  async remove(uid, id) {
    this.ownedSession(uid, id);
    try {await this.request(uid, `${api}/sessions/${encodeURIComponent(id)}`, {method: 'DELETE'});}
    finally {this.sessions.delete(id);}
  }
  async disconnect(uid) {
    for (const [state, pending] of this.states) if (pending.uid === uid) this.states.delete(state);
    for (const [id, session] of this.sessions) if (session.uid === uid) {
      try {await this.remove(uid, id);} catch {this.sessions.delete(id);}
    }
    this.connections.delete(uid);
  }
}
