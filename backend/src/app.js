import express from 'express';
import multer from 'multer';
import helmet from 'helmet';
import {fileURLToPath} from 'node:url';
import {ApiError, errorHandler} from './errors.js';
import {readConfig} from './config.js';
import {firebaseVerifier, requireAuth, requireAdmin} from './middleware/auth.js';
import {PhotosService} from './services/photos.js';
import {GoogleSignInService} from './services/google-signin.js';
import {AnalysisService, readAnalysisInput} from './services/analyses.js';

export function createApp({config = readConfig(), verifyToken, photosService, signInService, analysisService} = {}) {
  const app = express(), photos = photosService || new PhotosService(config);
  const signIn = signInService || new GoogleSignInService(config);
  const analyses = analysisService || new AnalysisService(config, photos);
  const upload = multer({storage: multer.memoryStorage(), limits: {
    fileSize: 10 * 1024 * 1024, files: 1, fields: 1, parts: 2, fieldSize: 16 * 1024,
  }}).single('audio');
  app.disable('x-powered-by');
  app.use(helmet({
    // Firebase popup sign-in needs access to the cross-origin window.
    crossOriginOpenerPolicy: {policy: 'same-origin-allow-popups'},
    contentSecurityPolicy: {directives: {
      defaultSrc: ["'self'"], scriptSrc: ["'self'", 'https://apis.google.com'],
      styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'blob:', 'data:'],
      // Recorded voice playback uses a temporary object URL in the signed-in workspace.
      mediaSrc: ["'self'", 'blob:'],
      connectSrc: ["'self'", 'https://*.googleapis.com', 'https://*.firebaseapp.com'],
      frameSrc: ['https://*.firebaseapp.com', 'https://accounts.google.com'],
      upgradeInsecureRequests: config.secureCookies ? [] : null,
    }}, strictTransportSecurity: config.secureCookies ? undefined : false,
  }));
  app.use(express.json({limit: '32kb'}));
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('origin') && req.get('origin') !== config.origin) return next(new ApiError(403, 'ORIGIN_REJECTED', 'Use the Roomwise application to make this request.'));
    next();
  });
  app.get('/api/health', (req, res) => res.json({status: 'ok', service: 'roomwise', authConfigured: config.authConfigured, photosConfigured: config.photosConfigured, photoStore: 'ephemeral-single-process'}));
  app.get('/api/config', (req, res) => res.json({firebase: config.authConfigured ? config.firebase : null, photosConfigured: config.photosConfigured, signInConfigured: config.signInConfigured}));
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
      const result = await signIn.callback({state: req.query.state, browserNonce, code: req.query.code, error: req.query.error});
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
    try {const result = await photos.callback({state: req.query.state, nonce, code: req.query.code, error: req.query.error}); res.redirect(303, `/app.html?photos=${result}#editor`);}
    catch (error) {
      if (error.code === 'PHOTOS_CONSENT_FAILED') return res.redirect(303, '/app.html?photos=failed#editor');
      next(error);
    }
  });
  app.use('/api', requireAuth(verifyToken || firebaseVerifier(config)));
  app.post('/api/analyses', (req, res, next) => {
    try {analyses.reserve(req.user.uid);} catch (error) {return next(error);}
    let handedOff = false;
    const release = () => {if (!handedOff) {handedOff = true; analyses.release(req.user.uid);}};
    res.once('close', release);
    upload(req, res, error => {
      try {
        if (error) throw new ApiError(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400, 'INVALID_ANALYSIS_UPLOAD', 'Upload one audio recording under 10 MB and photo metadata.');
        if (res.destroyed) {release(); return;}
        const input = readAnalysisInput(req.body?.metadata, req.file);
        const analysis = analyses.start(req.user.uid, input); handedOff = true;
        res.status(202).json({analysis});
      } catch (failure) {release(); next(failure);}
    });
  });
  app.get('/api/analyses/:id', (req, res) => res.json({analysis: analyses.get(req.user.uid, req.params.id)}));
  app.get('/api/me', (req, res) => res.json({user: req.user}));
  app.get('/api/photos/connection', (req, res) => res.json(photos.status(req.user.uid)));
  app.post('/api/photos/oauth/start', async (req, res) => {const {authorizationUrl, nonce} = await photos.authorize(req.user.uid); res.cookie('rw_photos_nonce', nonce, cookieOptions).json({authorizationUrl});});
  app.delete('/api/photos/connection', async (req, res) => {await photos.disconnect(req.user.uid); res.status(204).end();});
  app.post('/api/photos/sessions', async (req, res) => res.status(201).json(await photos.createSession(req.user.uid)));
  app.get('/api/photos/sessions/:id', async (req, res) => res.json(await photos.poll(req.user.uid, req.params.id)));
  app.get('/api/photos/sessions/:id/items', async (req, res) => res.json(await photos.list(req.user.uid, req.params.id)));
  app.get('/api/photos/sessions/:id/items/:itemId/content', async (req, res) => {const {bytes, mimeType} = await photos.image(req.user.uid, req.params.id, req.params.itemId); res.type(mimeType).set('Content-Disposition', 'inline').send(bytes);});
  app.delete('/api/photos/sessions/:id', async (req, res) => {await photos.remove(req.user.uid, req.params.id); res.status(204).end();});
  const later = feature => (req, res, next) => next(new ApiError(501, 'NOT_IMPLEMENTED', `${feature} is planned for a later sprint.`));
  app.use('/api/projects', later('Saved projects and Firestore history'));
  app.use('/api/plans', later('ADK planning and plan history'));
  app.use('/api/admin', requireAdmin, later('Administrator tools'));
  app.use('/api', (req, res, next) => next(new ApiError(404, 'NOT_FOUND', 'API route was not found.')));
  app.use(express.static(fileURLToPath(new URL('../../frontend/dist', import.meta.url))));
  app.use((req, res) => res.status(404).type('text').send('Page not found.'));
  app.use(errorHandler);
  return {app, close: () => {analyses.close?.(); photos.close?.(); signIn.close?.();}};
}
