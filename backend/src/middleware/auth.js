import {applicationDefault, getApps, initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {ApiError} from '../errors.js';
export function firebaseVerifier(config) {
  let auth;
  return async token => {
    if (!config.authConfigured) throw new ApiError(503, 'AUTH_NOT_CONFIGURED', 'Google sign-in is not configured yet.');
    if (!auth) {
      const app = getApps().find(app => app.name === 'roomwise') || initializeApp({projectId: config.firebase.projectId, credential: applicationDefault()}, 'roomwise');
      auth = getAuth(app);
    }
    return auth.verifyIdToken(token, true);
  };
}
export function requireAuth(verifyToken) {
  return async (req, res, next) => {
    const match = /^Bearer ([^\s]+)$/i.exec(req.get('authorization') || '');
    if (!match) return next(new ApiError(401, 'SIGN_IN_REQUIRED', 'Sign in to continue.'));
    try {
      const claims = await verifyToken(match[1]);
      if (!claims.uid) throw new Error('Missing UID');
      req.user = {uid: claims.uid, email: claims.email || null, name: claims.name || null, admin: claims.admin === true};
      if (claims.email_verified === true && claims.firebase?.sign_in_provider === 'google.com') {
        req.verifiedGoogleEmail = claims.email;
      }
      next();
    } catch (error) {
      if (error instanceof ApiError) return next(error);
      if (['app/invalid-credential', 'auth/insufficient-permission', 'app/invalid-app-options'].includes(error.code)) {
        return next(new ApiError(503, 'AUTH_SERVICE_UNAVAILABLE', 'Server authentication needs configuration.'));
      }
      next(new ApiError(401, 'INVALID_SESSION', 'Your session could not be verified. Sign in again.'));
    }
  };
}
export function requireAdmin(req, res, next) {
  if (!req.user?.admin) return next(new ApiError(403, 'ADMIN_REQUIRED', 'Administrator access is required.'));
  next();
}
