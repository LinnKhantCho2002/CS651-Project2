# Local analysis verification — November 5, 2026

The shared `.env` was tested against the current application source. Its Firebase/model project, model enable flag, Firestore enable flag, global model location and localhost origin were correct. The first check found that this machine's normal Application Default Credentials could not refresh because university reauthentication had expired. Sharing an `.env` does not share or refresh that external credential file. The ordinary gcloud CLI login and ADC login are separate.

After the user completed the official ADC sign-in and the quota project was set to `roomwise-cs651-lcho`, the normal application ADC clients passed the joined HTTP workflow below. This identifies a real local failure mode on this machine; it does not establish the exact cause on Sean's computer without his error details/version.

## Actual checks

- Frontend build and 20 backend tests passed.
- Chrome 156 and WebKit 26.5 native recording/validation, playback, review, project controls, errors/retry and cleanup fixtures passed with no page errors.
- The real Express multipart `/api/analyses` route validated WebM/Opus and MP4/AAC speech bytes, retrieved the selected-photo fixture, ran actual Gemini photo and audio calls, and persisted the completed analysis to real Firestore.
- Both formats then passed HTTP analysis lookup, reviewed project creation/reopen/update, original-model-result preservation and project/child deletion. Foreign test identities received 404 for analysis/project reads, update and delete.
- The same matrix passed first with explicit working gcloud credentials, then with the application's ordinary default ADC/Firestore and Gemini clients after reauthentication. Long opaque selected-photo IDs were included.
- Only randomly named test-owner records were cleaned up. Paid-attempt counters remain intact; the two runs consumed four analysis reservations and eight model calls total.
- The deployed service still reports healthy on revision `roomwise-00006-pas`. No production source or deployment was changed by these tests.

[Normal ADC workflow results](evidence/sprint-2/local-verification/http-adc.json) · [Explicit CLI-credential comparison](evidence/sprint-2/local-verification/http-gcloud.json) · [Browser fixtures](evidence/sprint-2/local-verification/browser-fixtures.json)

## Scope limits

The joined HTTP test runs an isolated server on `127.0.0.1` with synthetic verified identities and a selected-photo fixture. It uses actual encoded generated speech, Gemini and Firestore. It does not add a production authentication bypass, use an existing user's records, or claim live Google OAuth or a physical-microphone recording. Browser fixtures are a separate test layer. A complete human Google Photos → fresh microphone → analysis → reviewed save demonstration remains a separate acceptance gate.

Sean's screenshot error text was absent from current `main`; confirm his checkout/modified backend version before attributing that error to this implementation. Do not overwrite his local work. His project/resource IAM grants and OAuth test-user enrollment were verified separately.

## Reproduce locally

From this repository root, with the existing local `.env`, Node 24.12+, ffmpeg/ffprobe and macOS `say` available:

```sh
gcloud auth application-default login YOUR_STUDENT_EMAIL
gcloud auth application-default set-quota-project roomwise-cs651-lcho
npm run check
ROOMWISE_LIVE_TESTS=1 node --env-file=.env scripts/verify-http-analysis.mjs
```

The explicit opt-in makes **four real model calls** and writes/deletes only its disposable test records. Obtain spending authorization before running it. It does not print OAuth secrets or access tokens. The default mode uses normal local ADC. The optional `ROOMWISE_TEST_CREDENTIALS=gcloud` mode uses the active CLI account; `ROOMWISE_TEST_ACCOUNT` can select a specific already-authenticated CLI account. This comparison does not change production credentials.

If using normal user ADC, an unrelated `GOOGLE_APPLICATION_CREDENTIALS` file override in the environment can select a different identity. Updating `.env` also requires restarting Express. Use `npm run doctor` for configuration presence, and inspect the local backend error code for remaining failures; never share tokens or the full `.env`.
