import {access} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readConfig} from '../backend/src/config.js';
const config = readConfig();
console.log(`Node ${process.version}; app origin ${config.origin}`);
console.log(`Firebase web settings: ${config.authConfigured ? 'present (not a live access check)' : 'missing'}`);
console.log(`Full-page Google sign-in: ${config.signInConfigured ? 'configured (not a live access check)' : 'missing server OAuth client'}`);
console.log(`Photos OAuth settings: ${config.photosConfigured ? 'present (not a live access check)' : 'missing'}`);
console.log(`Photos callback: ${config.photos.redirectUri}`);
console.log('Server Firebase credentials: Application Default Credentials required; values are never printed.');
try {await access(new URL('../frontend/dist/app.html', import.meta.url)); console.log('Frontend build: present');}
catch {console.log('Frontend build: missing; run npm run build');}
console.log('Photos sessions/tokens are held in memory for this local prototype.');
console.log(`Firestore enabled: ${config.databaseEnabled}; model enabled: ${config.model.enabled}; model: ${config.model.name}. Flags are not live readiness checks.`);
console.log(`GA4 client configured: ${Boolean(config.ga4.measurementId)}; server secret configured: ${Boolean(config.ga4.apiSecret)}.`);
console.log(`Layout suggestions enabled: ${config.planning.enabled}; global daily limit: ${config.planning.dailyLimit}; per-account daily limit: ${config.planning.userDailyLimit}. Uses the existing Vertex/ADC model.`);
try {
  await promisify(execFile)(process.env.FFPROBE_PATH || 'ffprobe', ['-version'], {windowsHide: true, timeout: 5000, maxBuffer: 16000});
  console.log('Audio reader (ffprobe): available.');
} catch {console.log('Audio reader (ffprobe): unavailable. Install FFmpeg and restart your terminal, or set FFPROBE_PATH to its absolute executable path in .env.');}
console.log('See docs/setup.md and docs/sprint-1.md for remaining live verification.');
