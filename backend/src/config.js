const planningLimit = (value, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) && number !== 0 ? Math.min(10, Math.max(1, Math.floor(number))) : fallback;
};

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
    databaseEnabled: env.FIRESTORE_ENABLED === 'true',
    model: {enabled: env.GEMINI_ENABLED === 'true', project: env.GOOGLE_CLOUD_PROJECT || firebase.projectId, location: env.GOOGLE_CLOUD_LOCATION || 'global', name: env.GEMINI_MODEL || 'gemini-3.8-flash'},
    analysisDailyLimit: Math.min(20, Math.max(1, Number(env.ANALYSIS_DAILY_LIMIT) || 20)),
    planning: {enabled: env.PLANNING_ENABLED === 'true', dailyLimit: planningLimit(env.PLANNING_DAILY_LIMIT, 5), userDailyLimit: planningLimit(env.PLANNING_USER_DAILY_LIMIT, 3)},
    ga4: {measurementId: /^G-[A-Z0-9]+$/.test(env.GA4_MEASUREMENT_ID || '') ? env.GA4_MEASUREMENT_ID : '', apiSecret: env.GA4_API_SECRET || '',
      propertyId: /^\d{1,20}$/.test(env.GA4_PROPERTY_ID || '') ? env.GA4_PROPERTY_ID : ''},
    analytics: {
      enabled: env.ANALYTICS_DASHBOARD_ENABLED === 'true',
      viewerUid: env.ANALYTICS_VIEWER_UID || '',
      viewerEmails: new Set((env.ANALYTICS_VIEWER_EMAILS || '').split(',').map(email => email.trim().toLowerCase()).filter(Boolean)),
    },
    port: Number(env.PORT || 8080), origin: origin.origin, secureCookies: origin.protocol === 'https:', firebase, photos, googleSignIn,
    signInConfigured: Boolean(googleSignIn.clientId && googleSignIn.clientSecret),
    authConfigured: Object.values(firebase).every(Boolean), photosConfigured: Boolean(photos.clientId && photos.clientSecret),
  };
}
