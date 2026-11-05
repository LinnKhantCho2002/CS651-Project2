# Sprint 2 integration evidence — November 5, 2026

Sprint scope is November 3–8, due Sunday November 8 at 11 p.m. PST. Linn is performing the authorized solo catch-up. Historical team assignments remain; no teammate review is claimed.

## Implemented and checked

- PR #26 merged the existing-editor extension after frontend verification. It adds native fresh recording, photo/voice review and account-project controls without replacing Project 1's editor.
- Real owned Google Photos bytes and encoded WebM/Opus or MP4/AAC audio now feed separate Vertex `gemini-3.8-flash` calls. Runtime schemas reject unreliable responses; reviewed measurements never come from image guesses. No ADK layout generation is implemented.
- Firestore Native `(default)` in `us-west1` has database deletion protection and backend-only client rules. Verified UID paths, atomic original/correction saves, staged-result TTL, account isolation and retryable child-first project deletion are implemented.
- [Live service evidence](evidence/sprint-2/live-services.json): real Firestore CRUD with randomly generated test-owner paths, immutable originals versus corrections, foreign-owner rejection and cleanup. Actual Gemini processed the existing generated sample image and freshly generated test speech. These are service smoke tests, not two real team-member workflows or physical-microphone evidence.
- [Final database check](evidence/sprint-2/live-database.json) confirms CRUD/deletion after the cleanup-order correction.
- [Browser fixture evidence](evidence/sprint-2/browser-fixtures.json): Chrome 156 and WebKit 26.5 tested native encoding, actual backend packet-timing validation, playback/cleanup, review, project lifecycle, account switching, failures/retry and mobile width. Browser audio is an oscillator stream; fixture API results are simulated. The signed-out editor was also checked against real Express.
- The frontend build and 20 backend tests pass. Backend automated checks cover authentication, OAuth, provider/media limits, strict requests, verified identity propagation, model safety/schema/source validation, actual encoded audio parsing, bounded error categories, and Measurement Protocol delivery shape. Caught UI failures are deduplicated and bounded; reporting failures never report themselves.
- GA4 property/stream enabled with optional sharing off: [configuration evidence](evidence/sprint-2/analytics-property.json). Client events, server Measurement Protocol code and structured Cloud Logging are implemented. Server delivery still needs its private secret.
- Firestore-backed analysis caps are 20/day globally and 6/account/day. Each attempt has two calls at most, no automatic inference retries, one active analysis per process, bounded media and a request deadline. Only structured results persist; raw media stays transient.

A temporary Cloud Run job also verified Firestore create/read/delete, native ffprobe decoding and an actual Gemini photo call under the production runtime service account. [Runtime evidence](evidence/sprint-2/runtime-service-account.json). The job and its disposable data were removed after success. A local Docker run stalled before container creation; this managed-runtime check is the actual image/runtime proof.

## Deployed application check

Revision `roomwise-00006-pas` now serves 100% of normal traffic. The actual signed-in browser saved a project, reloaded/reopened it, updated its name and showed the changed fields in the Firebase console. After cleanup of only this verification record, opening its stale list entry produced a recoverable 404 and a safe `frontend_error` in Cloud Logging; Refresh projects recovered with 200. [Browser evidence](evidence/sprint-2/deployed-browser.json), [logs](evidence/sprint-2/client-error-logging.json), [revision](evidence/sprint-2/cloud-run-status.json). This proves layout CRUD; it does not claim full fresh-media analysis or a second real account.

![Live project save](evidence/sprint-2/live-project-saved.png)

![Actual Firestore fields](evidence/sprint-2/firestore-live-project.png)

## Remaining acceptance gates

1. University Workspace blocks the Google Analytics console. Obtain permitted console access to create the server Measurement Protocol secret, inspect reports, and verify received client/server events. Instrumentation and HTTP delivery alone are not proof of reporting.
2. GitHub returned `has_wiki=false` after an enable request for the private repository; wiki Git access also failed. [Required source pages](wiki/README.md) are prepared without changing repository visibility or buying a plan. Restore the exact existing proposal PDF/link and verify professor/class access.
3. Demonstrate the complete deployed workflow with at least two actual team members, a newly added Photos image and fresh microphone speech. Capture authentic resulting analysis, edits, database CRUD, and app screenshots. Sprint 1 Photos evidence is historical, not proof of the new integrated path.
4. Collect genuine traffic over time and interpret at least three metrics. Keep synthetic/provider/test traffic distinct. Capture authentic board snapshots on future dates; missed historical snapshots cannot be recreated honestly.
5. Instructor OAuth testing enrollment, teammate repository access and external review remain unverified. ADK, generated layouts, final Analytics PDF, presentation/video, YouTube and Canvas are later deliverables.

## Reproduce bounded checks

`npm run check` builds and tests. Native audio validation requires ffmpeg/ffprobe locally; the Docker image includes it. The browser script uses the Playwright module installed on the test machine as documented in setup.

`ROOMWISE_LIVE_TESTS=1 node scripts/verify-live-integration.mjs` runs Firestore-only checks using the authorized gcloud account. Adding `ROOMWISE_MODEL_TESTS=1` explicitly opts into two charge-bearing model calls with generated test inputs. It only removes its own randomly named test paths. Do not run paid checks without a current spending authorization.

The authorized new integration spending ceiling is $5 education credits. The billing screen initially showed $49.97 remaining of $50, expiring August 18, 2027; that is an account-wide delayed balance, not a per-test live cost receipt.

`npm audit` reports six moderate transitive advisories in existing glob/minimatch/rimraf/Google dependency chains. The affected glob, minimatch and rimraf versions predate this change. A forced major override was not applied without compatibility evidence. No high/critical advisories were reported.

Internet Explorer is not available on this macOS test machine. Chrome and Safari/WebKit results above are actual checks; no IE result is claimed.
