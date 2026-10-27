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
| `/api/projects`, `/api/analyses`, `/api/plans` | Firebase | 501 until later sprint implementation |
| `/api/admin/*` | Firebase + verified admin claim | 403 for ordinary users, 501 for admins until implementation |

The browser's authenticated API client retries once with a refreshed Firebase token after a 401. User-specific editor state is keyed by UID. Photos consent, token, and Picker session identity are separate from Firebase sign-in.

Future project/analysis/plan IDs must always be loaded under `users/{verifiedUid}/...`; an authenticated user must never be able to select another UID in an API request or model tool call. Validate request and model-response schemas before implementing these routes.
