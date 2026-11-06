# API contracts

Express serves the compiled frontend and API from one origin. Public runtime web settings come from `/api/config`; no build-time secret injection is used.

Protected calls require `Authorization: Bearer <Firebase ID token>`. The backend verifies the token, including revocation, and derives `uid` from verified claims. Ignore any client/model-supplied owner identity. Mutating browser requests must use `APP_ORIGIN`. All API responses use `Cache-Control: no-store`.

Errors have shape `{ "error": { "code": "SIGN_IN_REQUIRED", "message": "Sign in to continue." } }`. Expected states include 401 missing/invalid identity, 403 insufficient permission, 404 another user's/missing selection, 409 connection/selection pending, 410 provider expiry, 413 excessive size, 429 provider backoff, 501 later feature, 503 missing configuration, and 504 provider timeout. Logs contain route/code only, excluding query strings and raw provider errors.

| Method/path | Authorization | Response |
| --- | --- | --- |
| `GET /api/health` | Public | Service status and configuration-presence flags; not a provider readiness check |
| `GET /api/config` | Public | Public Firebase configuration or `null`; Photos-configured and server-sign-in-configured flags |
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
| `/api/projects`, `/api/plans` | Firebase | 501 until later sprint implementation |
| `/api/admin/*` | Firebase + verified admin claim | 403 for ordinary users, 501 for admins until implementation |

The browser's authenticated API client retries once with a refreshed Firebase token after a 401. User-specific editor state is keyed by UID. Photos consent, token, and Picker session identity are separate from Firebase sign-in.

Future project/analysis/plan IDs must always be loaded under `users/{verifiedUid}/...`; an authenticated user must never be able to select another UID in an API request or model tool call. Validate request and model-response schemas before implementing these routes.

## Proposed Sprint 2 frontend contract

This is the client draft for [RW-09](https://github.com/LinnKhantCho2002/CS651-Project2/issues/11), not an agreed backend contract. The analysis POST/GET contract is now implemented; project routes still respond with `501`. See [Gemini setup](gemini-setup.md) for configuration and limits. Changes to the eventual wire format belong in `frontend/src/workspace-api.js`. No local storage, pretend analysis, or browser auth override is used by the application.

| Method/path | Proposed request and response |
| --- | --- |
| `POST /api/analyses` | `multipart/form-data`: `metadata` is JSON `{photoSelection: {sessionId, itemIds}, audio: {durationMs}}`; `audio` is the recording file. Return `{analysis}` with a stable `id` and `status` (`queued`, `processing`, `completed`, `failed`). |
| `GET /api/analyses/:id` | Return `{analysis}` with the same ID and current state. The client polls about every 2 seconds, with a 2-minute request deadline. Cancel aborts the client request; it does not promise to cancel server work. |
| `GET /api/projects` | `{projects: [{id, name, updatedAt}]}`. Only the authenticated user's projects. |
| `GET /api/projects/:id` | `{project: {id, name, room, items, review, updatedAt}}`. |
| `POST /api/projects` | JSON `{name, room, items, review}` → `{project}` with the created ID and saved data. |
| `PATCH /api/projects/:id` | Same editable fields → `{project}` with the updated data. |
| `DELETE /api/projects/:id` | `204` after removing the project and child analyses. |

For completed analyses, `photo.furniture` contains `{id, name, observation, sourcePhotoIds, uncertainty}` entries, where source IDs refer to selected items and `uncertainty` is a string (empty if absent). `photo.uncertainties` is a list of notes. `audio` contains `transcript` and lists `goals`, `retain`, `changes`, `priorities`, and `measurements`. The backend can return `model` and `createdAt` for provenance.

The recorder proposes 1–120 seconds, at most 10 MB, with browser-selected WebM/Opus or MP4 audio. Confirm accepted formats, actual server-side byte/duration limits, and provider compatibility in RW-09. The backend must retrieve the actual bytes through the owned Picker selection and reject expired or foreign references. The browser retains the selection after preview. It attempts cleanup when replacing photos, disconnecting, or unmounting the workspace; abrupt navigation or network failure falls back to expiration. Do not persist audio, preview URLs, tokens or transient Picker links in project records.

`room` is `{width, depth}` in meters. `items` is the manually edited layout array `{id, name, x, y, width, depth, angle, color}` (angle 0/90°, color `#rrggbb`). `review` is `null` or `{analysisId, inventory, audio, geometry}`. `inventory` has the same shape as `photo.furniture`, with user edits; `audio` has the shape above with corrections. `geometry` is `{width, depth, confirmed, door: {x, y, width, depth, confirmed}}`, with door-area coordinates relative to the room's top-left corner. A non-null review must reference an owned analysis. A project save should persist the original analysis provenance and reviewed corrections under the owning project. After review, Build editable layout explicitly replaces the example with scaled photo placement and confirmed geometry. Changes after building mark the canvas stale until the user explicitly rebuilds.

## Implemented Gemini analysis

Authenticated `POST /api/analyses` returns `202 {analysis: {id, status}}`; `GET /api/analyses/:id` returns the owning user's job. Completed results include `photo`, `audio`, `model` and `createdAt`. Failed jobs include a sanitized `error: {code, message}`. Jobs expire after 30 minutes and are process-local. Audio is decoded and its actual duration checked on the server. See [limits and live acceptance](gemini-setup.md). Projects and plans remain unimplemented.

## Photo placement and editable-layout extension

New furniture entries include nullable `placement: {x,y,width,depth,angle}` in normalized room coordinates. Width/depth describe the final rotated footprint; angle is 0/90. Valid footprints stay within [0,1] on each axis. Older analyses may omit placement. Reviewed entries may include measured/estimated metric `dimensions: {width,depth,confirmed}`.

The proposed project payload additionally accepts optional `layout: {source: "photo-estimate", analysisId, door, startingRoom, startingItems, photoPlacementCount, estimatedSizeCount}` alongside current `room`, `items` and `review`. This preserves the starting comparison and custom doorway across retrieval; client parsing validates these fields. Actual Firestore routes remain unimplemented and must adopt/validate the extension before claiming durable persistence. See [photo layout](photo-layout.md).
