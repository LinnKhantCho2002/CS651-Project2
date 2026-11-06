# Photo and voice analysis

The existing **Analyze room** button now calls the server Gemini integration. This step returns observations and a voice brief for review. ADK planning and Firestore saving remain separate work.

## Local setup

1. From the repository root, run `npm ci` with Node 24.12 or newer. Installation includes a platform-specific FFmpeg binary for decoding microphone recordings. Do not copy Windows `node_modules` into a Linux deployment; the Dockerfile installs Linux dependencies itself.
2. Create a Gemini Developer API key in [Google AI Studio](https://aistudio.google.com/api-keys) for the intended project. Ensure that project has model access and quota. Existing Firebase and Photos OAuth credentials do not substitute for a Gemini key.
3. Add these entries to the root `.env` (keep your existing Firebase and Photos entries):

   ```dotenv
   GEMINI_API_KEY=your-key-here
   GEMINI_MODEL=gemini-3.5-flash-lite
   ```

   Keep the key on the server. Never put it in React, screenshots, Git, or chat. For Cloud Run, bind it through Secret Manager. The default model passed the synthetic image/audio integration check described below; select another supported image/audio + structured-output model if your project requires one.
4. Run `npm run doctor`, then `npm run dev`. Doctor checks configuration presence only. Restart after editing `.env`.
5. At `http://localhost:8080`, sign in, connect Google Photos, choose room photos and record a fresh voice brief (1–120 seconds). Click **Analyze room**. Review and correct the furniture observations, uncertainties and extracted voice requirements. Confirm room/door dimensions yourself.

## Backend behavior

- `POST /api/analyses` accepts the existing frontend multipart contract (`metadata` JSON and one `audio` file), authenticates before accepting the upload, and returns `202 {analysis: {id, status}}`.
- `GET /api/analyses/:id` returns only the verified owner's processing/completed/failed result. The client polls every two seconds.
- Photos are fetched through the existing owner-checked Picker service. Only selected still-image bytes reach Gemini. JPEG, PNG, WebP, HEIC and HEIF are accepted for analysis.
- Audio uploads are limited to 10 MB. FFmpeg decodes the actual recording to mono 16 kHz WAV, independently verifies actual duration, rejects invalid audio, and stops after a 15-second decoder deadline. Client-reported duration is also validated but is not trusted as proof.
- Total decoded audio + selected photo bytes are capped at 12 MB so base64 JSON stays below the inline request limit. Choose fewer/smaller images if needed. No provider file uploads or persistent raw-media storage are used.
- Gemini receives both image bytes and actual audio bytes. JSON Schema plus server validation checks the response, unique furniture IDs and source-photo references. Model output cannot select an owner UID or save a project.
- One active analysis per user and four globally are allowed. Jobs have a 90-second deadline. Up to 100 job records are retained, with a 30-minute result TTL. This process-local prototype loses results on restart and requires a single instance (or sticky routing) until shared storage/jobs are implemented. Jobs are not canceled by the browser Cancel button.
- Logs contain status, duration and error codes; no raw media, transcript, API key or provider error payload. Results are not durable Firestore analysis records yet.

## Verification and live acceptance

`npm run check` builds the frontend and runs backend tests, including injected Gemini responses, source ownership, invalid outputs, quota/failure/timeout behavior, upload limits, and real FFmpeg decoding of WebM/MP4 recordings. These tests make no paid Gemini calls and do not prove live provider access or recognition quality.

For live acceptance, use your own room image and microphone: verify recognizable furniture and transcript, record different requirements and verify changed extraction, try a second account, and confirm an invalid/expired Photos selection fails clearly. Record model identifier and results without exposing private media or credentials. Actual device/browser and deployed-container acceptance remain necessary.

References: [Google GenAI JavaScript SDK](https://googleapis.github.io/js-genai/), [audio understanding](https://ai.google.dev/gemini-api/docs/audio), [structured output](https://ai.google.dev/gemini-api/docs/structured-output), [model listing](https://ai.google.dev/gemini-api/docs/models).

## November 5 integration correction

Live isolated tests showed that the original bounded generation schema caused `400 INVALID_ARGUMENT`; image-only and audio-only requests succeeded. The provider now receives a compact shape schema, while the server still independently enforces string/array limits, unknown-property rejection, ownership/source references and unique furniture IDs. A complete service request using the repository sample-room image and a two-second synthesized tone completed with `gemini-3.5-flash-lite`, yielding five furniture observations and a server-validated result. The prior `gemini-3.8-flash` model timed out during the same check. This synthetic check does not verify transcription of a real microphone recording or the user's selected images.

Provider failures now distinguish rejected requests (400), denied access (401/403), unavailable models (404), quota limits (429), temporary overload (500/503) and provider timeout (504). Logs include only the processing stage and numeric provider status, alongside the existing timing/error codes. No provider error text or media is logged.
