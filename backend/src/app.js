import express from 'express';
import helmet from 'helmet';
import {fileURLToPath} from 'node:url';
import {ApiError, errorHandler} from './errors.js';
import {readConfig} from './config.js';
import {firebaseVerifier, requireAuth, requireAdmin} from './middleware/auth.js';
import {PhotosService} from './services/photos.js';
import {GoogleSignInService} from './services/google-signin.js';
import {ProjectStore} from './services/projects.js';
import {GeminiService} from './services/gemini.js';
import {Telemetry, requestTelemetry, logEvent} from './services/telemetry.js';
import {workspaceRoutes} from './routes/workspace.js';
import {planningRoutes} from './routes/plans.js';
import {planHistoryRoutes} from './routes/plan-history.js';
import {LayoutPlanner} from './services/planner.js';
import {AnalyticsService, mayViewAnalytics} from './services/analytics.js';

export function createApp({config = readConfig(), verifyToken, photosService, signInService, projectStore, modelService, plannerService, telemetryService, analyticsService, readAudio} = {}) {
  const app = express(), photos = photosService || new PhotosService(config);
  const signIn = signInService || new GoogleSignInService(config);
  const store = projectStore || new ProjectStore(config), model = modelService || new GeminiService(config);
  const analytics = analyticsService || new AnalyticsService(config, {db: () => store.db()});
  const telemetry = telemetryService || new Telemetry(config, {activities: analytics});
  const planner = plannerService || new LayoutPlanner(config, {model});
  app.disable('x-powered-by');
  app.use(helmet({
    // Firebase popup sign-in needs access to the cross-origin window.
    crossOriginOpenerPolicy: {policy: 'same-origin-allow-popups'},
    contentSecurityPolicy: {directives: {
      defaultSrc: ["'self'"], scriptSrc: ["'self'", 'https://apis.google.com', 'https://www.googletagmanager.com'],
      styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'blob:', 'data:'],
      // Recorded voice playback uses a temporary object URL in the signed-in workspace.
      mediaSrc: ["'self'", 'blob:'],
      connectSrc: ["'self'", 'https://*.googleapis.com', 'https://*.firebaseapp.com', 'https://*.google-analytics.com', 'https://www.googletagmanager.com'],
      frameSrc: ['https://*.firebaseapp.com', 'https://accounts.google.com'],
      upgradeInsecureRequests: config.secureCookies ? [] : null,
    }}, strictTransportSecurity: config.secureCookies ? undefined : false,
  }));
  app.use(express.json({limit: '256kb'}));
  app.use('/api', requestTelemetry);
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('origin') && req.get('origin') !== config.origin) return next(new ApiError(403, 'ORIGIN_REJECTED', 'Use the Roomwise application to make this request.'));
    next();
  });
  app.get('/api/health', (req, res) => res.json({status: 'ok', service: 'roomwise', authConfigured: config.authConfigured, photosConfigured: config.photosConfigured, databaseConfigured: config.databaseEnabled, modelConfigured: config.model.enabled, analyticsConfigured: Boolean(config.ga4.measurementId && config.ga4.apiSecret), photoStore: 'ephemeral-single-process'}));
  app.get('/api/config', (req, res) => res.json({firebase: config.authConfigured ? config.firebase : null, photosConfigured: config.photosConfigured, signInConfigured: config.signInConfigured, analyticsMeasurementId: config.ga4.measurementId || null}));
  const nonceCookie = {httpOnly: true, secure: config.secureCookies, sameSite: 'lax', path: '/api/auth/callback', maxAge: 10 * 60_000};
  const ticketCookie = {httpOnly: true, secure: config.secureCookies, sameSite: 'strict', path: '/api/auth/credential', maxAge: 60_000};
  const cookie = (req, name) => (req.get('cookie') || '').split(';').map(value => value.trim()).find(value => value.startsWith(`${name}=`))?.slice(name.length + 1);
  app.post('/api/auth/start', async (req, res) => {
    const {authorizationUrl, browserNonce} = await signIn.start();
    res.cookie('rw_signin_nonce', browserNonce, nonceCookie).json({authorizationUrl});
  });
  app.get('/api/auth/callback', async (req, res) => {
    const browserNonce = cookie(req, 'rw_signin_nonce');
    res.clearCookie('rw_signin_nonce', nonceCookie);
    try {
      const result = await signIn.callback({state: req.query.state, browserNonce, code: req.query.code, error: req.query.error, requestId: req.requestId});
      if (result.ticket) res.cookie('rw_signin_ticket', result.ticket, ticketCookie);
      res.redirect(303, `/login.html?signin=${result.status}`);
    } catch (error) {res.redirect(303, `/login.html?signin=${error.code === 'INVALID_SIGN_IN_STATE' ? 'expired' : 'failed'}`);}
  });
  app.post('/api/auth/credential', (req, res) => {
    const ticket = cookie(req, 'rw_signin_ticket');
    res.clearCookie('rw_signin_ticket', ticketCookie);
    res.json(signIn.consume(ticket));
  });
  const cookieOptions = {httpOnly: true, secure: config.secureCookies, sameSite: 'lax', path: '/api/photos/oauth/callback', maxAge: 10 * 60_000};
  // Callback uses a one-use OAuth state plus an HttpOnly browser nonce.
  app.get('/api/photos/oauth/callback', async (req, res, next) => {
    const nonce = (req.get('cookie') || '').split(';').map(value => value.trim()).find(value => value.startsWith('rw_photos_nonce='))?.slice('rw_photos_nonce='.length);
    res.clearCookie('rw_photos_nonce', cookieOptions);
    try {const result = await photos.callback({state: req.query.state, nonce, code: req.query.code, error: req.query.error, requestId: req.requestId}); res.redirect(303, `/app.html?photos=${result}#editor`);}
    catch (error) {
      if (error.code === 'PHOTOS_CONSENT_FAILED') return res.redirect(303, '/app.html?photos=failed#editor');
      next(error);
    }
  });
  app.use('/api', requireAuth(verifyToken || firebaseVerifier(config)));
  app.get('/api/me', (req, res) => res.json({user: req.user, ...(mayViewAnalytics(config, req.user, req.verifiedGoogleEmail) ? {analytics: true} : {})}));
  app.get('/api/analytics', async (req, res) => {
    if (!mayViewAnalytics(config, req.user, req.verifiedGoogleEmail)) throw new ApiError(403, 'ANALYTICS_ACCESS_REQUIRED', 'This account does not have access to Roomwise analytics.');
    const range = req.query.days ?? '7';
    if (!['7', '30'].includes(range)) throw new ApiError(400, 'INVALID_ANALYTICS_RANGE', 'Select 7 or 30 days.');
    res.json(await analytics.report(Number(range)));
  });
  app.get('/api/photos/connection', (req, res) => res.json(photos.status(req.user.uid)));
  app.post('/api/photos/oauth/start', async (req, res) => {const {authorizationUrl, nonce} = await photos.authorize(req.user.uid); res.cookie('rw_photos_nonce', nonce, cookieOptions).json({authorizationUrl});});
  app.delete('/api/photos/connection', async (req, res) => {await photos.disconnect(req.user.uid); res.status(204).end();});
  app.post('/api/photos/sessions', async (req, res) => res.status(201).json(await photos.createSession(req.user.uid)));
  app.get('/api/photos/sessions/:id', async (req, res) => res.json(await photos.poll(req.user.uid, req.params.id)));
  app.get('/api/photos/sessions/:id/items', async (req, res) => res.json(await photos.list(req.user.uid, req.params.id)));
  app.get('/api/photos/sessions/:id/items/:itemId/content', async (req, res) => {const {bytes, mimeType} = await photos.image(req.user.uid, req.params.id, req.params.itemId); res.type(mimeType).set('Content-Disposition', 'inline').send(bytes);});
  app.delete('/api/photos/sessions/:id', async (req, res) => {await photos.remove(req.user.uid, req.params.id); res.status(204).end();});
  const later = feature => (req, res, next) => next(new ApiError(501, 'NOT_IMPLEMENTED', `${feature} is planned for a later sprint.`));
  app.use('/api', workspaceRoutes({config, photos, store, model, telemetry, readAudio}));
  app.use('/api', planningRoutes({config, store, planner, telemetry}));
  app.use('/api', planHistoryRoutes({store, telemetry}));
  const errorReports = new Map();
  app.post('/api/client-errors', (req, res, next) => {
    const now = Date.now();
    for (const [key, value] of errorReports) if (now - value.started > 60000) errorReports.delete(key);
    const entry = errorReports.get(req.user.uid) || {started: now, count: 0};
    if (++entry.count > 5 || errorReports.size >= 1000) return next(new ApiError(429, 'ERROR_REPORT_LIMIT', 'Try again later.'));
    errorReports.set(req.user.uid, entry);
    const {kind, stage} = req.body || {};
    if (Object.keys(req.body || {}).some(key => !['kind', 'stage'].includes(key)) || !['runtime', 'unhandled_rejection', 'operation'].includes(kind) || !['workspace', 'photos', 'analysis', 'projects', 'recorder'].includes(stage)) return next(new ApiError(400, 'INVALID_ERROR_REPORT', 'Error report was invalid.'));
    logEvent('frontend_error', {kind, stage, requestId: req.requestId}); res.status(204).end();
  });
  app.use('/api/plans', later('Saved plan history'));
  app.use('/api/admin', requireAdmin, later('Administrator tools'));
  app.use('/api', (req, res, next) => next(new ApiError(404, 'NOT_FOUND', 'API route was not found.')));
  app.use(express.static(fileURLToPath(new URL('../../frontend/dist', import.meta.url))));
  app.use((req, res) => res.status(404).type('text').send('Page not found.'));
  app.use(errorHandler);
  return {app, close: () => {photos.close?.(); signIn.close?.();}};
}
