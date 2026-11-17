# Local architecture and extension points

The local implementation follows the Roomwise proposal's existing-source approach. It keeps `RoomCanvas`, `FurnitureItem`, `NumericField`, `MeasurementPanel`, `checkLayout`, `SavedLayout`, navigation, and assets. The Sprint 2 client adds recording, review, and authenticated project controls beside that editor. The existing Save layout action remains a tab preview; Save project requires a successful API response. Imported photos and reviewed observations do not generate furniture positions.

```mermaid
flowchart LR
  Browser[React: existing editor + account + photo import] -->|same-origin HTTP| API[Express]
  Browser -->|Google credential exchange| Firebase[Firebase Authentication]
  API -->|identity-only OAuth + one-use browser ticket| Identity[Google Sign-in]
  API -->|verify ID token + revocation| Firebase
  API -->|separate OAuth + PKCE| Consent[Google OAuth]
  API -->|create / poll / list / image bytes / delete| Picker[Google Photos Picker]
  API --> Store[Ephemeral per-user token/session store]
  API --> Gemini[Vertex Gemini photo and audio analysis]
  API --> Requirements[ADK requirements agent]
  Requirements --> Firestore
  Requirements -. contract .-> Layout[Layout agent]
  Requirements -. contract .-> Explanation[Explanation agent]
  API --> Firestore[Owned projects, original analyses and corrections]
```

The current root `npm` workspaces provide separate frontend/backend packages without changing the original multipage `.html` URLs. Express serves the esbuild output; no separate frontend development port, proxy, or broad CORS policy is needed. Dependency versions are pinned in manifests and `package-lock.json`.

## Sprint 2 and later modules

| Module | Proposed work | Guardrails |
| --- | --- | --- |
| VoiceBriefRecorder | Implemented client microphone, playback, re-recording, and cleanup; encoded server validation implemented | Fresh audio required for analysis; cap duration/size; client limits are not security controls |
| Analyses + AnalysisReviewPanel | Actual owned photo bytes and validated audio processed by Gemini; results reviewed before save | Credentials server-side; schema validation; source-image references; represent uncertainty |
| Projects + ProjectHistory | Account-owned Firestore CRUD with original analysis provenance, corrections and recursive deletion | Ownership on every operation; explicit delete; recursive child cleanup; no browser fallback storage |
| Planning + PlanningStatus | Pinned supported ADK package; sequential Requirements, Layout, Explanation agents | Current SDK/version feasibility check before installation; job status for slow work |
| validateLayout | Shared deterministic bounds/overlap/confirmed door checks | Extend the original `checkLayout`; model output cannot override validation or user identity |
| RecommendationPanel | Reasons, unresolved conflicts, prioritized action list | Ground output in reviewed inputs; explicit user action saves a version |
| Telemetry | GA4 client/server events, authenticated frontend-error intake, Cloud Logging | No raw photos/audio/tokens; define completion/save/repeat-use denominators before collection |
| Admin | Optional protected UI and customer route if instructor scope requires it | Verified custom claim; server secrets; no plaintext credential form in frontend |

GenAI SDK/model and Firestore are implemented after billing, IAM, API and live-service checks. The Issue #41 requirements agent is implemented under `agents/requirements_agent`. It accepts the reviewed project contract, emits a versioned requirements object with source paths, and refuses to produce a ready plan when inputs are missing, unconfirmed, or contradictory. The optional live ADK adapter is kept separate from the offline normalizer so fixture verification never needs credentials. Persist its result as the project's optional `requirements` field; the existing authenticated project read then exposes the same contract to later agents. Analysis limits bound provider usage; no model credentials are included in the browser.

### Requirements agent contract

Input is the saved project's reviewed `review` object: reviewed inventory/photo observations, confirmed geometry, and the reviewed voice brief. Output is:

```json
{
  "version": 1,
  "status": "ready | needs_resolution",
  "constraints": [{"id": "...", "statement": "...", "sourcePaths": ["review.geometry.width"]}],
  "mustHaves": [{"id": "...", "statement": "...", "sourcePaths": ["review.audio.goals[0]"]}],
  "preferences": [{"id": "...", "statement": "...", "sourcePaths": ["review.audio.priorities[0]"]}],
  "conflicts": [{"id": "...", "message": "...", "sourcePaths": ["..."], "resolution": "user_review_required"}]
}
```

Run the independent normal and contradictory fixtures with the commands in `agents/requirements_agent/README.md`. The contradictory case must remain `needs_resolution`; downstream agents must not silently continue from it.

For a saved authenticated project, the workspace's **Generate requirements** action calls `POST /api/projects/:id/requirements`. The backend loads the project through the owner-scoped project store, sends that reviewed project to the runner, validates the versioned result, and saves it back in the same project. The Docker runtime includes Python for this runner. A `needs_resolution` result is still saved for user review, but downstream layout work must not treat it as ready.

## Deployment/storage boundary

The Docker image can serve the frontend and API together. The current in-memory Photos store is for local/single-process development: no durable consent, multi-instance coordination, or media retention is provided. A later store must encrypt tokens, expire state, enforce ownership, and support cleanup. A single-instance Cloud Run smoke deployment can exercise the current prototype but may lose selections on restart; it does not complete production readiness.

The AWS Project 1 site remains the entry point in the proposal and can link to the eventual Project 2 service. The initial Cloud Run deployment is live; no AWS site migration was performed. See [deployment](deployment.md) for the actual service and verification.

The Firebase web package currently pulls an older gRPC dependency through its unused Firestore subpackage. A scoped root override pins `@grpc/grpc-js` to `1.14.6` for that subpackage; backend dependencies retain their own supported ranges. Recheck the override when updating Firebase.

## Browser sign-in compatibility

Real testing in the in-app browser exposed popup and cross-site storage limitations. The configured application uses Firebase's documented independent-provider method: a server Google OAuth flow requests `openid email profile`, validates PKCE/state/browser and OIDC nonces, then hands a one-use, browser-bound ticket to the same-origin frontend. React redeems that ticket and exchanges the Google ID token through `signInWithCredential`. Protected APIs still accept only verified Firebase ID tokens. Photos uses its own OAuth client and explicit Picker scope. No Google token appears in redirect query strings. Google/Firebase helpers remain available for popup sign-in when no server sign-in client is configured.

## Photo-estimated starting layout

The photo-to-layout feature extends the integrated Gemini photo schema and Firestore project DTO rather than replacing their routes or credentials. Reviewed normalized footprints scale to confirmed room dimensions; explicit measured sizes override estimates. Deterministic client geometry checks show bounds, overlap and user-confirmed doorway conflicts. The current canvas and starting comparison persist through the existing ProjectStore transaction. Existing GA4 and authenticated error reporting remain wired. This is a provisional existing-room estimate; ADK rearrangement remains separate.
