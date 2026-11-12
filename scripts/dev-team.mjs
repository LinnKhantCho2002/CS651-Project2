import {spawnSync} from 'node:child_process';
import {access, mkdir} from 'node:fs/promises';
import {createServer} from 'node:net';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import concurrently from 'concurrently';
import {GoogleAuth} from 'google-auth-library';

const project = 'roomwise-cs651-lcho';
const origin = 'http://localhost:8080';
const host = '127.0.0.1';
const sdkConfig = join(homedir(), '.roomwise', project, 'gcloud');
const credentials = join(sdkConfig, 'application_default_credentials.json');
const oauthSecrets = {
  GOOGLE_SIGN_IN_CLIENT_SECRET: 'roomwise-google-signin-client-secret',
  GOOGLE_PHOTOS_CLIENT_SECRET: 'roomwise-photos-client-secret',
};

// Firebase's restricted browser key and OAuth client IDs are public app identifiers.
const config = {
  PORT: '8080',
  APP_ORIGIN: origin,
  ROOMWISE_LISTEN_HOST: host,
  FIREBASE_API_KEY: 'AIzaSyCA-tIdlGIcbnA1rNzExj-ghH2iBU0dtZI',
  FIREBASE_AUTH_DOMAIN: 'roomwise-cs651-lcho.firebaseapp.com',
  FIREBASE_PROJECT_ID: project,
  FIREBASE_APP_ID: '1:348532082235:web:c6eb7b575a15bb79f0fe1e',
  GOOGLE_SIGN_IN_CLIENT_ID: '348532082235-b1ldfjloampate8f4c29ibm688o5cvps.apps.googleusercontent.com',
  GOOGLE_SIGN_IN_REDIRECT_URI: `${origin}/api/auth/callback`,
  GOOGLE_PHOTOS_CLIENT_ID: '348532082235-igdreb9gunrkaqmisohu7mdej0aiqs40.apps.googleusercontent.com',
  GOOGLE_PHOTOS_REDIRECT_URI: `${origin}/api/photos/oauth/callback`,
  FIRESTORE_ENABLED: 'true',
  GEMINI_ENABLED: 'true',
  GOOGLE_CLOUD_PROJECT: project,
  GOOGLE_CLOUD_QUOTA_PROJECT: project,
  GOOGLE_CLOUD_LOCATION: 'global',
  GEMINI_MODEL: 'gemini-3.8-flash',
  ANALYSIS_DAILY_LIMIT: '20',
  // Use the team's real cloud endpoints even in a shell configured for another app.
  FIRESTORE_EMULATOR_HOST: '',
  FIREBASE_AUTH_EMULATOR_HOST: '',
  GOOGLE_VERTEX_BASE_URL: '',
  GEMINI_API_KEY: '',
  GOOGLE_API_KEY: '',
  GA4_MEASUREMENT_ID: '',
  GA4_API_SECRET: '',
  GOOGLE_APPLICATION_CREDENTIALS: credentials,
};

class SetupError extends Error {}

async function checkPort() {
  await new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', () => reject(new SetupError('Port 8080 is unavailable. Stop the other local server and retry.')));
    probe.listen(8080, host, () => probe.close(resolve));
  });
}

async function signInIfNeeded(refresh) {
  const alreadyConfigured = await access(credentials).then(() => true, () => false);
  if (alreadyConfigured && !refresh) return;
  if (!process.stdin.isTTY) throw new SetupError('Open a terminal and run npm run dev:team to sign in with your school Google account.');

  await mkdir(sdkConfig, {recursive: true, mode: 0o700});
  console.log('Choose your authorized school Google account. This sign-in is saved in a separate Roomwise profile.');
  const args = ['auth', 'application-default', 'login', '--disable-quota-project'];
  const windows = process.platform === 'win32';
  const cliEnv = {...process.env, CLOUDSDK_CONFIG: sdkConfig, CLOUDSDK_CORE_PROJECT: project};
  delete cliEnv.GOOGLE_APPLICATION_CREDENTIALS;
  if (windows && spawnSync('where.exe', ['gcloud.cmd'], {stdio: 'ignore'}).status !== 0) {
    throw new SetupError('Install the Google Cloud CLI, make sure gcloud is on PATH, and retry.');
  }
  const result = windows
    ? spawnSync(`gcloud.cmd ${args.join(' ')}`, {shell: true, stdio: 'inherit', env: cliEnv})
    : spawnSync('gcloud', args, {stdio: 'inherit', env: cliEnv});
  if (result.error?.code === 'ENOENT') {
    throw new SetupError('Install the Google Cloud CLI, make sure gcloud is on PATH, and retry.');
  }
  if (result.status !== 0) throw new SetupError('Google sign-in did not complete. Run npm run dev:team -- --login to retry.');
}

async function loadSecrets() {
  let client;
  try {
    const auth = new GoogleAuth({keyFilename: credentials, scopes: ['https://www.googleapis.com/auth/cloud-platform']});
    client = await auth.getClient();
    client.quotaProjectId = project;
    const {token} = await client.getAccessToken();
    if (!token) throw new Error('Missing access token');
  } catch {
    throw new SetupError('Roomwise Google credentials could not be used. Check your connection and run npm run dev:team -- --login.');
  }

  return Object.fromEntries(await Promise.all(Object.entries(oauthSecrets).map(async ([variable, name]) => {
    try {
      const {data} = await client.request({
        url: `https://secretmanager.googleapis.com/v1/projects/${project}/secrets/${name}/versions/latest:access`,
        timeout: 15000,
        retry: false,
      });
      const value = Buffer.from(data.payload.data, 'base64').toString('utf8').trim();
      if (!value || /[\r\n\0]/.test(value)) throw new Error('Invalid OAuth secret value');
      return [variable, value];
    } catch (error) {
      const status = error.response?.status;
      if (status === 403) throw new SetupError(`Access denied for ${name}. Ask the project admin to check Secret Accessor on this secret and Service Usage Consumer on ${project}.`);
      if (status === 401) throw new SetupError('Google sign-in expired. Run npm run dev:team -- --login.');
      throw new SetupError(`Could not load ${name}. Check your connection and ask the project admin to check its active secret version.`);
    }
  })));
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || args[0] !== '--login')) throw new SetupError('Usage: npm run dev:team [-- --login]');
  if (spawnSync('ffprobe', ['-version'], {stdio: 'ignore', timeout: 5000}).status !== 0) {
    throw new SetupError('Install FFmpeg and make sure ffprobe is on PATH. Roomwise uses it to validate voice recordings.');
  }
  await checkPort();
  await signInIfNeeded(args.includes('--login'));
  const secrets = await loadSecrets();
  const build = spawnSync(process.execPath, [process.env.npm_execpath, 'run', 'build'], {stdio: 'inherit'});
  if (build.status !== 0) throw new SetupError('Frontend build failed. Check the build output above.');

  console.log(`Open ${origin}/app.html. Room analysis uses the shared ${project} billing account.`);
  // The direct Node command avoids loading .env. Only Express receives the OAuth secrets.
  const {result} = concurrently([
    {name: 'web', command: 'npm run dev --workspace frontend'},
    {name: 'api', command: 'node --watch src/server.js', cwd: fileURLToPath(new URL('../backend/', import.meta.url)), env: {...config, ...secrets}},
  ], {killOthersOn: ['failure', 'success']});
  await result.catch(() => {process.exitCode = 1;});
}

main().catch(error => {
  // Provider and subprocess errors can contain request credentials.
  console.error(`Roomwise setup: ${error instanceof SetupError ? error.message : 'Could not start the team launcher.'}`);
  process.exitCode = 1;
});
