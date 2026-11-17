# Gemini room-layout integration repair

Reviewed feature: `codex/gemini-room-layout` at `f861ef28607657541ed678b4d331f96fd7c5c41c`.
Main baseline: `ddda9b9ac82bc5a949dbcaef5ed5d2a37b4d5c32`.

The editable photo-layout feature now extends the main implementation instead of replacing its backend, authentication, or telemetry.

## Review findings addressed

1. **Project storage:** restored main's Firestore routes, ProjectStore, analysis ownership/transfer, and frontend project history. Project DTOs now additionally accept measured furniture dimensions and the photo-layout baseline/doorway metadata. Existing projects without these fields remain supported. Main's IAM, feature flags, quotas and authorization checks remain intact.
2. **Gemini configuration:** retained main's Vertex AI service and Application Default Credentials. `GEMINI_ENABLED`, `GOOGLE_CLOUD_PROJECT` (or the existing Firebase fallback), `GOOGLE_CLOUD_LOCATION`, and `GEMINI_MODEL` retain their meanings. No `GEMINI_API_KEY` is required. Photo output additionally includes optional provisional normalized placements. Removed the duplicate Developer API scaffold and its obsolete setup instructions.
3. **Analytics:** restored GA4 initialization, client/server events, public configuration, privacy filtering, and authenticated `/api/client-errors`. The layout's analysis and project API calls retain the existing instrumentation.
4. **Clean installation:** restored main's dependency manifests/lockfile, including `zod` and the team SDK version. Docker retains main's FFmpeg installation. Generated `frontend/dist` files are excluded from the proposed branch tree and rebuilt with `npm run build`.

## Validation

- `npm ci`: passed using the restored lockfile.
- `npm run check`: production build passed; 27 backend tests and 10 layout tests passed.
- Chrome 157: full isolated browser flow passed, including native synthetic WebM recording/playback validated by server-side ffprobe, photo analysis response handling, dragging/resizing/rotation, baseline comparison, stale-review protection, project create/reload/open/update/delete, and account clearing.
- WebKit 26.5: the review/editor/project flow passed with no page errors. This Windows WebKit runtime lacks MediaRecorder; native recording is explicitly skipped and a fixture analysis is seeded only in the test bundle. This is not a claim of Safari microphone acceptance.
- Added integration tests exercise the real ProjectStore with a fake Firestore transport, including analysis transfer, layout round trips, cross-account rejection, and deletion. Existing backend tests continue covering routes, media validation, model boundaries, and telemetry.

No live Gemini or Firestore requests were made for this repair. Browser project requests use an isolated fixture API, not a real cloud database. Cloud acceptance still requires the shared project's enabled flags, ADC/IAM, database, billing and model access. Keep private `.env` values out of Git; do not replace team credentials with placeholders from `.env.example`.

## Layout behavior retained

Users review the photo inventory, enter/confirm room and doorway measurements, then choose **Build editable layout**. Furniture positions from photos are provisional estimates. Missing placements have explicit editable fallbacks. The canvas supports dragging, dimensions, rotation, collision/bounds warnings, a starting comparison and project persistence. Updating the review never silently replaces existing canvas edits.

See [photo-layout.md](photo-layout.md) for the data contract and local workflow.

Local audio-reader follow-up: an optional `FFPROBE_PATH` selects the server's executable when a Windows terminal has stale PATH settings. Missing/inaccessible tools now produce a server configuration error instead of blaming a valid recording. The doctor command checks availability; tests cover the explicit path, pipe restrictions and failure distinction. Docker keeps using its existing FFmpeg installation, and bytes/timing/codec validation remains intact.

Saved-project compatibility: account projects with reviewed analysis and no photo-layout metadata can keep saving their existing canvas. Browser tests cover rename, position/rotation/size edits, reload, tab previews, canceled rebuilds and explicit conversion. The original build requirement remains for new analyzed drafts, and starting a new project clears the compatibility state. ProjectStore regression coverage verifies updates preserve arrangements, omit synthetic metadata and retain immutable analysis ownership.
