# Suggested room layouts

The signed-in editor proposes an arrangement from the current furniture, room, confirmed doorway and reviewed voice goals. Generation produces a comparison preview; it never changes or saves the current room automatically.

## Setup and use

Run `npm ci` and retain the team's Vertex/ADC, Firebase and Firestore settings. Set `PLANNING_ENABLED=true` in your private `.env`, then restart the backend. No new API key or OAuth scope is required. `PLANNING_DAILY_LIMIT` defaults to 5 globally and `PLANNING_USER_DAILY_LIMIT` defaults to 3 per account. Both are bounded to integer values from 1–10; the global cap also applies to each account. For local RW-26 testing, set both values to `10` in your private `.env` and restart the backend. The UTC-day Firestore counters include failed attempts after authorization and are shared by suggestions and Generate requirements. Existing attempts still count after a limit change or restart; the limit is a daily total, not additional attempts. Local and hosted instances using the same Firestore database share these counters; changing local environment values does not change the hosted server’s configured limits.

Analyze/review/build a room, or open an existing saved project with reviewed analysis. Confirm room/door dimensions and a goal; the reviewed and editor room dimensions must match. Suggestions support 1–20 items, each able to fit in a supported orientation.

1. Choose **Suggest a new layout** and compare the before/suggested plans, reasons, moving steps, tradeoffs and unmet goals.
2. **Keep current layout** discards the preview. **Apply suggested layout** changes the editable items explicitly.
3. **Undo applied suggestion** restores the prior arrangement. Undo after additional furniture edits asks before discarding them.
4. Continue editing and use **Save project** to persist the arrangement. Applying is not saving. Original comparisons and reviewed analysis remain intact. Older projects do not acquire fabricated photo-layout metadata.

Room/goal changes make an un-applied suggestion stale and disable Apply. Editing while generation is running aborts/discards the pending result. Cancellation, errors and account/project changes cannot apply a late result to the current room.

## Planner and validation

The official `@google/adk` package is pinned to 2.5.0. An ADK `Workflow` runs Requirements, Layout and Explanation `LlmAgent`s sequentially. A `BaseLlm` adapter uses the existing `GeminiService.generate` boundary, retaining its explicit Vertex configuration, ADC, no-retry provider policy and bounded usage logs. The Requirements agent sees reviewed goals/retain/changes/priorities; raw media and the full transcript are not sent again.

The Layout agent returns positions and 0/90-degree angles only. Shared deterministic checks validate the complete ID set, bounds, overlap and doorway clearance before the Explanation agent is called. Furniture sizes/names/colors, inventory membership, room and doorway never come from model output. Conflicts return an error instead of being silently clamped or resized. There are at most three model calls and no repair/retry loop.

There are no agent tools, filesystem/web access or model-controlled database operations. ADK debug logging is disabled; per-run telemetry uses `NO_CONTENT`, while existing application telemetry sends bounded outcomes/counts. Do not override this with content-capturing exporters in production. Each request owns an ephemeral ADK session, deleted on completion/error.

Requests remain open during processing, with a 90-second server deadline, a 100-second client deadline and one active plan/process. This matches the existing single-process prototype. Cancellation cannot guarantee that a provider stops billing an accepted call.

Rectangular checks do not prove a navigable path, accessibility, physical fit or moving safety. Windows, unknown fixtures and nonrectangular walls are not inferred. Check real measurements and walking space; model explanations can leave soft goals unmet.

## API and persistence

`POST /api/plans` accepts `{project: {name, room, items, review, layout?}, projectId?}` through the strict project schema. The verified UID must own the staged analysis or the saved original under the supplied owned project. Checks precede quota/inference; a request cannot choose an owner.

The 201 response is `{plan: {id, room, items, summary, goals, changes: [{itemId,reason}], steps, tradeoffs, unmetGoals, cautions, model, createdAt}}`. The client independently validates geometry and immutable attributes and keeps an in-memory source signature for stale-result detection; that signature grants no authorization.

Errors include 400 invalid/unconfirmed inputs, 401 missing identity, 404 missing/foreign source, 422 conflicting candidate, 429 busy/usage cap, 503 disabled configuration and 504 cancellation/deadline. Generated explanations are staged as server-owned receipts for 24 hours; this does not save a project or version. Explicit saves adopt the receipt and accepted positions. Per-project [Plan history](plan-history.md) saves immutable snapshots and explanations. `planUsage/{UTC-day}` holds counters and hashed account keys, using existing backend Firestore IAM.

Docker copies `shared/` into build/runtime stages and keeps its existing FFmpeg installation. Enable the planning flag in the deployed environment when the team is ready. Private `.env` files and machine-specific audio paths stay out of Git.

## Verification

Tests run the real ADK workflow with injected responses and verify stage ordering/data flow, rejection before explanation, ownership, persisted caps, concurrency/cancellation and client validation. Existing CRUD, older-project compatibility, media and telemetry checks remain in the suite.

Chrome/WebKit fixtures exercise preview, apply/undo, explicit save, stale results, invalid output, cancellation, account cleanup and mobile comparison. Chrome uses native encoded synthetic WebM. Windows WebKit without MediaRecorder explicitly skips recording. No paid Vertex calls or private media uploads are made by these tests. Live model quality and deployed acceptance still require team verification.

SDK references: [Google ADK TypeScript quickstart](https://adk.dev/get-started/typescript/), [Google ADK JS](https://github.com/google/adk-js), and the pinned package's shipped Workflow/LlmAgent/BaseLlm/Runner/telemetry API types.

## Review requirements before planning

Open a saved, reviewed project in **My saved layouts** and choose **Generate requirements**. This uses the same ADK requirements stage as suggestions and stores the result with the review. Lists and conflicts show their source fields. Fix any conflicts and save the review before continuing. A changed review clears the generated result. Layout suggestions reuse the saved assessment when the reviewed inputs still match.

## Explanations tied to the review (RW-26)

The explanation agent now supplies the per-item reasons and links them to server-derived reviewed requirements. Both the preview and saved-version view show those exact requirement statements and the checked suggested positions. Unknown references or incomplete reasons are rejected; older saved explanations remain readable. See [RW-26 design and acceptance checks](explanation-agent.md).
