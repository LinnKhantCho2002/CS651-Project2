# API contracts

Express serves the compiled frontend and API from one origin. Public runtime web settings come from `/api/config`; no build-time secret injection is used.

Protected calls require `Authorization: Bearer <Firebase ID token>`. The backend verifies the token, including revocation, and derives `uid` from verified claims. Ignore any client/model-supplied owner identity. Mutating browser requests must use `APP_ORIGIN`. All API responses use `Cache-Control: no-store`.

Errors have shape `{ "error": { "code": "SIGN_IN_REQUIRED", "message": "Sign in to continue." } }`. Expected states include 401 missing/invalid identity, 403 insufficient permission, 404 another user's/missing selection, 409 connection/selection pending, 410 provider expiry, 413 excessive size, 429 provider backoff, 501 later feature, 503 missing configuration, and 504 provider timeout. Logs contain route/code only, excluding query strings and raw provider errors.

| Method/path | Authorization | Response |
| --- | --- | --- |
| `GET /api/health` | Public | Service status and configuration-presence flags; not a provider readiness check |
| `GET /api/config` | Public | Public Firebase configuration or `null`; Photos-configured and server-sign-in-configured flags plus public `analyticsMeasurementId` |
| `POST /api/auth/start` | Public, same-origin browser | Google identity-only authorization URL; HttpOnly nonce cookie |
| `GET /api/auth/callback` | OAuth state + browser nonce + PKCE + OIDC nonce | One-use 60-second HttpOnly credential ticket; redirect to login page |
| `POST /api/auth/credential` | Browser's one-use ticket cookie | Google ID token for immediate Firebase SDK exchange; no-store; ticket consumed and cookie cleared |
| `GET /api/me` | Firebase | `{user: {uid, email, name, admin}}` |
| `GET /api/photos/connection` | Firebase | `{configured, connected, expiresAt}` |
| `POST /api/photos/oauth/start` | Firebase | `{authorizationUrl}` plus HttpOnly nonce cookie |
| `GET /api/photos/oauth/callback` | OAuth state + browser nonce + PKCE | Code exchange then redirect to `/app.html?photos=connected#editor`; canceled consent redirects with `photos=canceled` |
| `DELETE /api/photos/connection` | Firebase | Clear this user's connection and tracked sessions; 204 |
| `POST /api/photos/sessions` | Firebase + Photos connection | 201 `{id, pickerUri, mediaItemsSet, pollIntervalMs, expiresAt}` |
| `GET /api/photos/sessions/:id` | Owner | Picker state, throttled to provider interval |
| `GET /api/photos/sessions/:id/items` | Owner | `{items: [{id, filename, mimeType}], maxPhotos}`; paginated provider retrieval; still images only |
| `GET /api/photos/sessions/:id/items/:itemId/content` | Owner | Bounded image bytes with image Content-Type; no browser-visible provider token/base URL |
| `DELETE /api/photos/sessions/:id` | Owner | Attempt provider deletion, clear local state; 204 on success |
| `POST /api/plans` | Firebase + owned analysis | Validated ADK suggestion preview; see contract below |
| `GET /api/plans` | Firebase | 501; use the per-project plan-history endpoints below |
| `POST /api/client-errors` | Firebase | Allowlisted `{kind, stage}` categories only, at most 5/minute/account; 204 |
| `/api/admin/*` | Firebase + verified admin claim | 403 for ordinary users, 501 for admins until implementation |

The browser's authenticated API client retries once with a refreshed Firebase token after a 401. User-specific editor state is keyed by UID. Photos consent, token, and Picker session identity are separate from Firebase sign-in.

Project/analysis/plan IDs must always be loaded under `users/{verifiedUid}/...`; an authenticated user must never be able to select another UID in an API request or model tool call. Request and model-response schemas are validated on the backend.

## Sprint 2 implemented contract

The backend now implements [RW-09](https://github.com/LinnKhantCho2002/CS651-Project2/issues/11) in the wire format used by `frontend/src/workspace-api.js`. No local storage, pretend analysis, or browser auth override is used by the application.

| Method/path | Request and response |
| --- | --- |
| `POST /api/analyses` | `multipart/form-data`: `metadata` is JSON with required `photoSelection.itemIds`. For a device upload, send one to three `photo` files in the same order as the IDs. For Google Photos, send the owned `photoSelection.sessionId` and up to 12 selected IDs. Both sources accept an optional `goal` (up to 1,000 characters) and an optional `audio` file with matching `metadata.audio.durationMs`. Returns 201 `{analysis}` after analysis and persistence. Failures use the normal error envelope. The client also supports queued/processing responses for a future worker. |
| `GET /api/analyses/:id` | Return `{analysis}` with the same ID and current state. The client polls about every 2 seconds, with a 2-minute request deadline. Cancel aborts the client request; it does not promise to cancel server work. |
| `GET /api/projects` | `{projects: [{id, name, updatedAt}]}`. Only the authenticated user's projects. |
| `GET /api/projects/:id` | `{project: {id, name, room, items, review, updatedAt}}`. |
| `POST /api/projects` | JSON `{name, room, items, review}` → `{project}` with the created ID and saved data. |
| `PATCH /api/projects/:id` | Same editable fields → `{project}` with the updated data. |
| `DELETE /api/projects/:id` | `204` after removing the project and child analyses. |

For completed analyses, `photo.furniture` contains `{id, name, observation, sourcePhotoIds, uncertainty}` entries, where source IDs refer to selected items and `uncertainty` is a string (empty if absent). `photo.uncertainties` is a list of notes. `audio` contains `transcript` and lists `goals`, `retain`, `changes`, `priorities`, and `measurements`. The backend can return `model` and `createdAt` for provenance.

The recorder accepts 1–120 seconds, at most 10 MB, with native WebM/Opus or MP4/AAC audio. The server inspects the encoded stream and packet timing with ffprobe, rejects video and other codecs, and permits only 0.1-second lower/1-second upper encoder tolerance. It does not trust the client duration or MIME header. Device photos may be JPEG, PNG or WebP. Picker photos may also be HEIC or HEIF. Both paths allow at most 7 MB per image and 24 MB of images per request. The backend retrieves Picker bytes through the owned session and rejects expired or foreign references. The browser retains the selection after preview. It attempts cleanup when replacing photos, disconnecting, or unmounting the workspace; abrupt navigation or network failure falls back to expiration. Do not persist audio, preview URLs, tokens or transient Picker links in project records.

`room` is `{width, depth}` in meters. `items` is the manually edited layout array `{id, name, x, y, width, depth, angle, color}` (angle 0/90°, color `#rrggbb`). `review` is `null` or `{analysisId, inventory, audio, geometry}`. `inventory` has the same shape as `photo.furniture`, with user edits; `audio` has the shape above with corrections. `geometry` is `{width, depth, confirmed, door: {x, y, width, depth, confirmed}}`, with door-area coordinates relative to the room's top-left corner. A non-null review must reference an owned analysis. A project save atomically persists the original analysis provenance and reviewed corrections under the owning project. The default editor builds an estimated first draft after analysis. A review with `geometry.scaleMode: "estimated"` can be saved without confirmed room and door measurements. Either mode can save a layout with an empty goal list.

The model is `gemini-3.8-flash` on the global Vertex endpoint with ADC. Each analysis uses one image request. A voice memo adds one audio request. A typed goal is included directly in the returned goals. Photo-only results have an empty transcript. The deadline is 100 seconds with no automatic model retries. There is one active analysis per process, a Firestore-backed limit of 20 analyses/day globally and 6/account/day, including failed model attempts. Raw inputs remain transient. Unsaved structured analyses expire after 24 hours with Firestore TTL cleanup; saved originals are retained under the project. The client can retry a canceled request, but cancellation cannot guarantee that the provider stops billing an already accepted call.

GA4 client events use the public measurement ID. Server events require a separate private Measurement Protocol secret. Optional `X-Analytics-Client-Id` and `X-Analytics-Session-Id` headers correlate the consenting browser session; absent/invalid IDs suppress server event delivery. These IDs never authorize data access. No PII, raw media, transcripts, project names, document IDs, or URL queries are analytics parameters.

## Photo-layout extension

Photo inventory entries may include nullable `placement: {x,y,width,depth,angle}`. Positions and final rotated footprints are normalized to the room axes; angle is 0/90 and valid footprints remain inside the unit rectangle. Reviewed entries may add metric `dimensions: {width,depth,confirmed}`.

Project writes accept optional `layout: {source: "photo-estimate", analysisId, door, startingRoom, startingItems, photoPlacementCount, estimatedSizeCount, reviewSignature?}`. Zod validates the extension, matching inventory IDs, owned-analysis reference consistency and starting geometry consistent with the selected scale mode. The existing Firestore transaction persists it and retains the immutable original analysis. Existing routes, Vertex/ADC configuration and telemetry are preserved. The browser recomputes reviewSignature on load; it grants no authority.

## Layout suggestions

`POST /api/plans` accepts `{project: {name, room, items, review, layout?}, projectId?}`. It returns 201 `{plan: {id, room, items, summary, goals, changes, steps, tradeoffs, unmetGoals, cautions, model, createdAt}}` without changing a project. A reviewed goal, matching layout geometry and an owned staged or saved analysis are required. Suggestions retain 1–20 item IDs and physical dimensions and are validated before explanation. The client independently checks the response, previews it, and requires explicit Apply; persistence uses existing project routes. Enable `PLANNING_ENABLED` with the existing Vertex/ADC and Firestore configuration. Runs have at most three model calls, persisted usage caps and a 90-second server deadline. See [full contract](layout-suggestions.md).

## Saved plan versions

See [Plan history](plan-history.md) for `POST/GET /api/projects/:projectId/plans` and `GET /api/projects/:projectId/plans/:versionId`. Explicit saves append immutable snapshots and atomically update the current project; opening a version only loads the editor. The strict project DTO accepts an optional server-issued `recommendationId`, with server-side ownership and analysis checks before adopting explanations.

## Linked placement explanations

New `POST /api/plans` responses include `requirements: [{id, statement, sourcePaths}]` and `changes[].requirementIds`. Statements/source paths come from the reviewed input, and reasons come from the ADK explanation stage after geometry validation. The server rejects unknown references and incomplete per-item explanations before staging the plan. Stored recommendations and version responses preserve these fields; legacy recommendations omit both. See [RW-26](explanation-agent.md).
