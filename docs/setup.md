# Local setup

## Baseline

1. Use Node 24.12+ (the `.nvmrc` selects Node 24), then run `npm ci` at the repository root.
2. Copy `.env.example` to `.env`. Keep `.env` local; the root ignore file excludes it.
3. Run `npm run dev` and open `http://localhost:8080`. The example room can be edited before cloud configuration.
4. Run `npm run doctor` to see which configuration groups are missing. A “present” result checks values, not provider permissions.

Both frontend and backend use port 8080 through Express. Do not open the HTML files directly. If port 8080 is busy, choose another `PORT`, update `APP_ORIGIN` and `GOOGLE_PHOTOS_REDIRECT_URI`, and register the corresponding OAuth callback. Use `localhost` consistently; `127.0.0.1` is a different origin.

## Firebase sign-in (RW-03/RW-04/RW-07)

The configured Sprint 1 project is `roomwise-cs651-lcho`, owned by the education account. Use its existing Firebase app and OAuth clients rather than creating replacements. Public configuration is available through the running app; client secrets stay outside Git and in Cloud Secret Manager.

1. Register a Firebase web application. Put its public `apiKey`, `authDomain`, `projectId`, and `appId` into the matching `FIREBASE_*` variables.
2. Enable Google as an Authentication provider. Add `localhost` and the eventual deployment host to authorized domains. Configure the provider support email.
3. Give the Express process Application Default Credentials for the same project. Locally, use `gcloud auth application-default login` with appropriate permissions and set `GOOGLE_CLOUD_QUOTA_PROJECT` to the intended project, or set `GOOGLE_APPLICATION_CREDENTIALS` to a service-account file kept outside the repository. Never put that file under `frontend/` or inside the image.
4. For full-page sign-in across browsers, configure `GOOGLE_SIGN_IN_CLIENT_ID`, `GOOGLE_SIGN_IN_CLIENT_SECRET`, and `GOOGLE_SIGN_IN_REDIRECT_URI` using the Firebase Google provider's web OAuth client. Add these exact sign-in callbacks on that client: `http://localhost:8080/api/auth/callback` and the deployed `/api/auth/callback`. Keep this separate from the Photos client and its `/api/photos/oauth/callback`.
5. Restart the app and use Google sign-in. The server requests identity scopes only, validates state/PKCE/browser nonce and the Google ID token's audience/nonce, then issues a one-use 60-second HttpOnly ticket. React redeems it via a same-origin POST and calls Firebase `signInWithCredential`. Firebase issues the ID token used by `/api/me` and protected API routes. The workspace shows **Account verified.** only after `/api/me` confirms the same UID.
6. When only the public Firebase settings are present, popup sign-in remains available for browsers that support it. Full-page sign-in requires the server web client settings above; it does not depend on a cross-site Firebase auth iframe.
7. Repeat with a second independent account and verify missing/invalid tokens are rejected. Sign-out must clear the workspace and photo previews.

Firebase settings returned by `/api/config` are public web configuration. The backend never returns its credentials or the Photos OAuth client secret. Sign-in requests only Firebase identity; Photos consent remains separate.

The admin middleware checks a verified Firebase custom claim `admin === true`. No admin claim provisioning, customer database, or admin interface is implemented. Never trust a client-supplied admin flag or UID.

## Google Photos (RW-05/RW-06/RW-08)

1. Enable Google Photos Picker API in the intended Google project.
2. Configure the OAuth consent screen, app/home/privacy information, and testing audience as required by Google. Enroll two independent test accounts and prepare instructor access before a demonstration. Resolve any provider verification requirements.
3. Create a **Web application** OAuth client, separate from Firebase's sign-in consent.
4. Register this exact development redirect URI:

   `http://localhost:8080/api/photos/oauth/callback`

5. Put the web client ID and secret into `GOOGLE_PHOTOS_CLIENT_ID` and `GOOGLE_PHOTOS_CLIENT_SECRET`; keep the redirect URI aligned with `.env.example`. Restart the server.
6. Sign in to Roomwise, click **Connect Google Photos**, explicitly grant `https://www.googleapis.com/auth/photospicker.mediaitems.readonly`, and return to the workspace.
7. Click **Choose room photos**, then **Open Google Photos**. Select still photos and return to Roomwise. Picker polling follows Google's recommended interval and timeout. The API retrieves image bytes before the browser builds temporary previews.
8. Test cancellation, timeout, denied/revoked permission, a newly added Google Photos image, and a second independent account. Selected videos are ignored. At most 12 still images, each at most 12 MB, are retrieved at a maximum preview size of 1600 × 1600.

The OAuth callback validates a single-use state, PKCE verifier, and an HttpOnly browser nonce before associating consent with the Firebase user who initiated it. Connect in one tab at a time; starting another connection replaces the pending browser nonce. No tokens are returned to the frontend. Online access expires; reconnect when requested. Disconnect removes Roomwise's in-memory connection and sessions; revoke the app's Google account permissions separately if desired.

## Instructor access preparation

The OAuth app is **External / Testing**. Both the education and personal test accounts were enrolled and tested. The instructor's exact Google account is not known, so no instructor access test is claimed.

Before demonstrating: obtain the exact Google account the instructor will use; add it under Google Auth Platform → Audience → Test users in `roomwise-cs651-lcho`; verify both callback registrations and Firebase authorized domains; have the instructor sign in and explicitly grant selected-item Photos access. Google may show an unverified test-app notice. Do not move to Production or claim Google verification merely to remove that notice. Testing consent/online tokens can expire; reconnect when asked. The app can import a newly uploaded sample photo; do not require sharing private library images. Review Google's verification requirements before wider access.

## Current limits

- No Google/Firebase credentials are committed. The local `.env` and server-side Secret Manager bindings are configured for `roomwise-cs651-lcho`; values are excluded from Git. Local automated tests use isolated injected providers, never a runtime demo login.
- OAuth tokens/connections are process-local and expire; restart requires reconnecting. A shared, encrypted token/session store is required before multiple backend instances or durable connections.
- Imported Photos selections are retained for analysis. Cleanup is attempted on replacement, cancellation, disconnect, workspace unmount or sign-out. An abrupt page exit, network failure or restart may leave a provider session until it expires. Previews are temporary browser object URLs.
- Signed-out visitors can edit the public illustrative room. The editor remounts on account changes, clearing tab-local saved layouts. Account-owned projects and structured analyses can be saved to Firestore when configured; raw media remains transient.
- Run with HTTPS for deployment; the server then uses Secure cookies. The configured full-page sign-in and Content Security Policy were checked on the deployed app with two real accounts.

## Sprint 2 frontend verification

Run `npm run check` for the production build and backend tests. The isolated browser smoke check uses the real workspace components, native MediaRecorder with synthetic audio, and a loopback-only fixture API. It also opens the real signed-out Express app and exercises its existing editor. The test substitutes Firebase only in its separate bundle; it does not add an auth bypass to the app.

With Playwright resolvable, Google Chrome installed, and Playwright WebKit installed:

```sh
node frontend/test/sprint2-smoke.mjs
```

If Playwright is provided outside the repository, set `ROOMWISE_PLAYWRIGHT_MODULE` to its module path. Set `ROOMWISE_TEST_ENGINE=chrome` or `webkit` to run one browser. Screenshots and results are written under `output/sprint-2/frontend/`.

The smoke flow covers WebM/Opus and MP4 recording/playback, simulated permission denial, removal, photo selection replacement, retry/cancel, malformed analysis results, review edits and measurement confirmation, project create/reopen/update/delete, and clearing account state. This is frontend fixture evidence against the [implemented contract](api.md#sprint-2-implemented-contract). Physical microphone/Safari acceptance and live Gemini, Firestore, and instructor access remain separate checks.

## Primary references

- [Firebase independent-provider sign-in and browser storage guidance](https://firebase.google.com/docs/auth/web/redirect-best-practices)
- [Firebase Google sign-in](https://firebase.google.com/docs/auth/web/google-signin)
- [Firebase ID-token verification](https://firebase.google.com/docs/auth/admin/verify-id-tokens)
- [Google OAuth web-server flow](https://developers.google.com/identity/protocols/oauth2/web-server)
- [Picker sessions](https://developers.google.com/photos/picker/guides/sessions)
- [Picker media retrieval and authorization](https://developers.google.com/photos/picker/guides/media-items)

Dependency note: the local npm 11 `npm ls` command flags Firebase Firestore's original `~1.9.0` gRPC range despite the intentional root override to `1.14.6`. The clean install, build, backend tests, container build/runtime, and audit pass. Firestore is not used by the current browser code; reassess the override with future SDK upgrades.

## Sprint 2 cloud integration

Use the shared Firebase project; teammates do not need separate Firebase projects. The four Firebase web values remain public configuration. Never share the full server `.env`, service-account keys, OAuth secrets, or a GA4 server secret.

Set `FIRESTORE_ENABLED=true`, `GEMINI_ENABLED=true`, `GOOGLE_CLOUD_PROJECT=roomwise-cs651-lcho`, `GOOGLE_CLOUD_LOCATION=global`, `GEMINI_MODEL=gemini-3.8-flash`, and `GA4_MEASUREMENT_ID=G-12LKJ40XJS` only after confirming your authorized cloud access. Local ADC may need `gcloud auth application-default login` after university reauthentication expires. Production uses the runtime service account with `roles/firebaseauth.viewer`, `roles/datastore.user` and `roles/aiplatform.user`.

Install ffmpeg locally so `ffprobe` is on PATH; the manual Docker image already includes it. `/api/health` reports configuration flags, not live provider success. The private `GA4_API_SECRET` is pending permitted Analytics-console access; client analytics can be configured independently. Do not invent a secret or put it in frontend code.

See [current validation and open gates](sprint-2.md) and [API](api.md). Missing configuration returns explicit errors; no demo result substitutes for a real provider or database operation.

## Tested localhost analysis workflow

[November 5 local verification](local-verification.md) records the joined Express → Gemini photo/audio → Firestore analysis/review/project workflow for WebM and MP4, including account isolation and cleanup. The shared `.env` does not contain user ADC: each developer must authenticate their own permitted account. A working gcloud CLI login alone does not establish working Application Default Credentials.

## Photo-layout integration

Use the shared main environment: `FIRESTORE_ENABLED=true`, `GEMINI_ENABLED=true`, Vertex project/location/model and Application Default Credentials. No Gemini API key is required by this implementation. Analyze again to obtain placement estimates, review room/door measurements, and select Build editable layout. Save project uses the existing Firestore backend. See [photo-layout details](photo-layout.md).

`npm run check` includes the original backend tests and the layout geometry/parser tests. FFmpeg and ffprobe must be installed on PATH for encoded-audio tests. The Dockerfile retains its FFmpeg installation. Browser tests use Playwright and installed engines; native audio is validated in Chrome. Windows WebKit builds without MediaRecorder receive a test-only seeded analysis for layout/project coverage and explicitly report native-audio checks as skipped.

If Windows/VS Code still has an older PATH after installing FFmpeg, set `FFPROBE_PATH` in your private `.env` to the absolute `ffprobe.exe` path, then stop and restart `npm run dev`. Use forward slashes in the Windows path. This optional local override does not change Vertex, Firestore or Analytics configuration. Docker normally leaves it unset and uses its installed `ffprobe` on PATH. `npm run doctor` checks whether the selected executable runs. An unavailable reader returns `503 AUDIO_PROCESSOR_UNAVAILABLE`; unreadable media still returns `415 INVALID_AUDIO` and all audio validation remains enforced.

## Suggested arrangements

Run `npm ci` after pulling the planner dependency. Set `PLANNING_ENABLED=true` in your private environment and restart the backend. The planner uses the existing Gemini model/project/location and ADC plus Firestore for ownership and planning quotas. No new API key, OAuth scope, cloud service or service-account role is needed. Defaults allow 5 attempts globally and 3/account per UTC day, at most 3 model calls each. Build a reviewed room or open an older reviewed project, then use Suggest a new layout. Apply/undo and Save project remain explicit. See [layout suggestions](layout-suggestions.md).
