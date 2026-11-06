export function readConfig(env = process.env) {
  const origin = new URL(env.APP_ORIGIN || 'http://localhost:8080');
  if (!['http:', 'https:'].includes(origin.protocol) || origin.pathname !== '/' || origin.search || origin.hash) {
    throw new Error('APP_ORIGIN must be an HTTP(S) origin without a path.');
  }
  const firebase = {
    apiKey: env.FIREBASE_API_KEY || '', authDomain: env.FIREBASE_AUTH_DOMAIN || '',
    projectId: env.FIREBASE_PROJECT_ID || '', appId: env.FIREBASE_APP_ID || '',
  };
  const photos = {
    clientId: env.GOOGLE_PHOTOS_CLIENT_ID || '', clientSecret: env.GOOGLE_PHOTOS_CLIENT_SECRET || '',
    redirectUri: env.GOOGLE_PHOTOS_REDIRECT_URI || `${origin.origin}/api/photos/oauth/callback`,
  };
  if (new URL(photos.redirectUri).origin !== origin.origin) throw new Error('Photos callback must use APP_ORIGIN.');
  const googleSignIn = {
    clientId: env.GOOGLE_SIGN_IN_CLIENT_ID || '', clientSecret: env.GOOGLE_SIGN_IN_CLIENT_SECRET || '',
    redirectUri: env.GOOGLE_SIGN_IN_REDIRECT_URI || `${origin.origin}/api/auth/callback`,
  };
  if (new URL(googleSignIn.redirectUri).origin !== origin.origin) throw new Error('Google sign-in callback must use APP_ORIGIN.');
  return {
    port: Number(env.PORT || 8080), origin: origin.origin, secureCookies: origin.protocol === 'https:', firebase, photos, googleSignIn,
    gemini: {apiKey: env.GEMINI_API_KEY || '', model: env.GEMINI_MODEL || 'gemini-3.5-flash-lite'},
    signInConfigured: Boolean(googleSignIn.clientId && googleSignIn.clientSecret),
    authConfigured: Object.values(firebase).every(Boolean), photosConfigured: Boolean(photos.clientId && photos.clientSecret),
  };
}
