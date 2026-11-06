# Local architecture and extension points

The local implementation follows the Roomwise proposal's existing-source approach. It keeps `RoomCanvas`, `FurnitureItem`, `NumericField`, `MeasurementPanel`, `checkLayout`, `SavedLayout`, navigation, and assets. The Sprint 2 client adds recording, review, and authenticated project controls beside that editor. The existing Save layout action remains a tab preview; Save project requires a successful API response. Reviewed photo placement estimates can now populate the canvas after explicit confirmation of room/door geometry. See [photo-to-layout behavior](photo-layout.md).

```mermaid
flowchart LR
  Browser[React: existing editor + account + photo import] -->|same-origin HTTP| API[Express]
  Browser -->|Google credential exchange| Firebase[Firebase Authentication]
  API -->|identity-only OAuth + one-use browser ticket| Identity[Google Sign-in]
  API -->|verify ID token + revocation| Firebase
  API -->|separate OAuth + PKCE| Consent[Google OAuth]
  API -->|create / poll / list / image bytes / delete| Picker[Google Photos Picker]
  API --> Store[Ephemeral per-user token/session store]
  API --> Gemini[Photo and audio analysis]
  API -. later .-> ADK[Requirements / Layout / Explanation agents]
  API -. later .-> Firestore[Owned projects, analyses, plan versions]
```

The current root `npm` workspaces provide separate frontend/backend packages without changing the original multipage `.html` URLs. Express serves the esbuild output; no separate frontend development port, proxy, or broad CORS policy is needed. Dependency versions are pinned in manifests and `package-lock.json`.

## Sprint 2 and later modules

| Module | Proposed work | Guardrails |
| --- | --- | --- |
| VoiceBriefRecorder | Implemented client microphone, playback, re-recording, and cleanup; server upload, audio decoding and duration validation are implemented | Fresh audio required for analysis; cap duration/size; client limits are not security controls |
| Analyses + AnalysisReviewPanel | Review UI, adapter and server Gemini image/audio processing exist; live provider acceptance is pending | Credentials server-side; schema validation; source-image references; represent uncertainty |
| Projects + ProjectHistory | Client controls exist; Firestore create/list/read/update/delete is pending | Ownership on every operation; explicit delete; recursive child cleanup; no browser fallback storage |
| Planning + PlanningStatus | Pinned supported ADK package; sequential Requirements, Layout, Explanation agents | Current SDK/version feasibility check before installation; job status for slow work |
| validateLayout | Shared deterministic bounds/overlap/confirmed door checks | Extend the original `checkLayout`; model output cannot override validation or user identity |
| RecommendationPanel | Reasons, unresolved conflicts, prioritized action list | Ground output in reviewed inputs; explicit user action saves a version |
| Telemetry | GA4 client/server events, authenticated frontend-error intake, Cloud Logging | No raw photos/audio/tokens; define completion/save/repeat-use denominators before collection |
| Admin | Optional protected UI and customer route if instructor scope requires it | Verified custom claim; server secrets; no plaintext credential form in frontend |

Do not install GenAI/ADK or create paid resources merely to populate these seams. Select models/packages and verify provider readiness when those features begin. Firestore and ADK planning routes currently return authenticated 501 responses so consumers can agree contracts without fake persistence or generated output.

## Deployment/storage boundary

The Docker image can serve the frontend and API together. The current in-memory Photos store is for local/single-process development: no durable consent, multi-instance coordination, or media retention is provided. A later store must encrypt tokens, expire state, enforce ownership, and support cleanup. A single-instance Cloud Run smoke deployment can exercise the current prototype but may lose selections on restart; it does not complete production readiness.

The AWS Project 1 site remains the entry point in the proposal and can link to the eventual Project 2 service. The initial Cloud Run deployment is live; no AWS site migration was performed. See [deployment](deployment.md) for the actual service and verification.

The Firebase web package currently pulls an older gRPC dependency through its unused Firestore subpackage. A scoped root override pins `@grpc/grpc-js` to `1.14.6` for that subpackage; backend dependencies retain their own supported ranges. Recheck the override when updating Firebase.

## Browser sign-in compatibility

Real testing in the in-app browser exposed popup and cross-site storage limitations. The configured application uses Firebase's documented independent-provider method: a server Google OAuth flow requests `openid email profile`, validates PKCE/state/browser and OIDC nonces, then hands a one-use, browser-bound ticket to the same-origin frontend. React redeems that ticket and exchanges the Google ID token through `signInWithCredential`. Protected APIs still accept only verified Firebase ID tokens. Photos uses its own OAuth client and explicit Picker scope. No Google token appears in redirect query strings. Google/Firebase helpers remain available for popup sign-in when no server sign-in client is configured.

## Gemini analysis implementation

See [Gemini setup](gemini-setup.md). Owner-scoped process-local jobs retrieve selected image bytes, normalize and validate browser audio with FFmpeg, call the pinned GenAI SDK with JSON Schema, and validate output/source IDs. This does not implement the later ADK workflow or Firestore persistence.

## Photo-to-layout editor

Gemini returns provisional normalized footprints for existing furniture. `frontend/src/room-layout.js` converts these to metric canvas items, applies confirmed size overrides, handles ambiguous placement, and checks bounds/overlap/doorway conflicts. The original example room is retained for signed-out exploration. User-built rooms omit sample decoration and use confirmed doorway geometry. Starting estimates and current edits are separate snapshots. Rebuilding after review changes is explicit; the photo estimate does not implement the later ADK rearrangement workflow. See [the workflow and proposed persistence fields](photo-layout.md).
