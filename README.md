# Roomwise — CS651 Project 2

A photo and voice guided room planner extending the existing Project 1 React application.

Sprint 1 now runs **October 26–November 1, 2026**, rescheduled on October 27 because no team implementation was completed in the original October 22–25 window. Linn completed the catch-up implementation and acceptance checks on October 27. Original team owners and reviewer pairs remain as historical assignments; no teammate review or teammate runtime testing is claimed.

[Live application](https://roomwise-348532082235.us-west1.run.app) · [Sprint board](https://github.com/users/LinnKhantCho2002/projects/1) · [Milestone](https://github.com/LinnKhantCho2002/CS651-Project2/milestone/1)

## Deliverables

Progress on every Project 2 deliverable is tracked in one pinned issue: **[Project 2 Deliverables tracker #46](https://github.com/LinnKhantCho2002/CS651-Project2/issues/46)**. Its checklist links each deliverable to the issues that complete it, and GitHub shows overall progress there. Deliverable issues carry the `deliverable` label ([filter](https://github.com/LinnKhantCho2002/CS651-Project2/issues?q=label%3Adeliverable)).

For the remaining changes, push a feature branch and open a pull request against `main`. Link the component issue, describe the checks you ran, and request Sean’s review and merge.

| Deliverable | Issues | Owner(s) |
|---|---|---|
| Issue board and sprint milestones | [Sprint 1](https://github.com/LinnKhantCho2002/CS651-Project2/milestone/1) · Sprint 2 · [Sprint 3](https://github.com/LinnKhantCho2002/CS651-Project2/milestone/3) | Team |
| Meetings and minutes | [#44](https://github.com/LinnKhantCho2002/CS651-Project2/issues/44) | Shubham |
| Testing | [#37](https://github.com/LinnKhantCho2002/CS651-Project2/issues/37), [#24](https://github.com/LinnKhantCho2002/CS651-Project2/issues/24), [#45](https://github.com/LinnKhantCho2002/CS651-Project2/issues/45) | Linn, Priyansh |
| Documentation | [#23](https://github.com/LinnKhantCho2002/CS651-Project2/issues/23), [#44](https://github.com/LinnKhantCho2002/CS651-Project2/issues/44) | Shubham |
| Analytics reports | [#20](https://github.com/LinnKhantCho2002/CS651-Project2/issues/20), [#21](https://github.com/LinnKhantCho2002/CS651-Project2/issues/21), [#32](https://github.com/LinnKhantCho2002/CS651-Project2/issues/32), [#33](https://github.com/LinnKhantCho2002/CS651-Project2/issues/33) | Sean |
| ADK agents (requirements, layout, explanation) | [#41](https://github.com/LinnKhantCho2002/CS651-Project2/issues/41), [#42](https://github.com/LinnKhantCho2002/CS651-Project2/issues/42), [#43](https://github.com/LinnKhantCho2002/CS651-Project2/issues/43) | Priyansh, Sean |
| Final analytics PDF, presentation/video, Canvas submission | Listed in [#46](https://github.com/LinnKhantCho2002/CS651-Project2/issues/46); issues to be created | Team |

Issues #41–#45 were added from the Project 2 proposal minutes of meeting, which agreed items that were not yet on the board. Existing issue ownership was not changed.

## Run locally

Use Node 24.12 or newer and npm. From the repository root:

```sh
npm ci
cp .env.example .env
npm run dev
```

Open **http://localhost:8080**. Express serves the built React pages and API from the same origin. Frontend sources rebuild automatically; refresh the page to see changes. Backend source changes restart Express. Restart after changing `.env`.

The example room works without credentials. Real Google sign-in and Photos access require the settings in [setup](docs/setup.md). Missing settings disable sign-in/import and produce explicit API errors; there is no runtime authentication bypass or fabricated photo result.

```sh
npm run doctor  # Report configuration presence without printing values
npm run check   # Build frontend and run backend tests
npm run build
npm start      # Serve the built application without file watchers
```

## Structure

[Application source files and their GitHub issues](docs/component-issues.md)

| Path | Purpose |
| --- | --- |
| `frontend/src/workspace.jsx` | Reused Project 1 editor, SVG room canvas, measurements, comparison, saved-layout navigation |
| `frontend/src/components.jsx`, `public/` | Reused branding, navigation, static pages, CSS, and assets |
| `frontend/src/auth.jsx`, `login.jsx` | Firebase Google sign-in, sign-out, account state, authenticated API client |
| `frontend/src/PhotoImportPanel.jsx` | Separate Photos connection, selection, polling, image previews, and recovery |
| `frontend/src/VoiceBriefRecorder.jsx` | Fresh microphone capture, local playback, and recording cleanup |
| `frontend/src/AnalysisReviewPanel.jsx` | Review and correct returned furniture, voice brief, and room measurements |
| `frontend/src/ProjectHistory.jsx`, `workspace-api.js` | Authenticated project controls and the implemented Sprint 2 API adapter |
| `frontend/src/PlanHistoryScreen.jsx`, `backend/src/routes/plan-history.js` | Unified My saved layouts screen, project-linked versions, explanations and explicit editor restore |
| `backend/src/app.js`, `server.js` | Express routes, static hosting, security headers, and process lifecycle |
| `backend/src/middleware/auth.js` | Firebase ID-token verification and server-side admin claim check |
| `backend/src/services/google-signin.js` | Identity OAuth, PKCE/nonces, short-lived one-use Firebase credential handoff |
| `backend/src/services/photos.js` | OAuth state/PKCE, per-user Picker sessions, image-byte retrieval, cleanup |
| `backend/src/services/projects.js`, `schemas.js` | Owned Firestore transactions, original/corrected results and strict DTOs |
| `backend/src/services/gemini.js`, `media.js` | Actual photo/audio inference and encoded recording validation |
| `backend/src/routes/workspace.js` | Authenticated media and project HTTP routes |
| `backend/src/services/telemetry.js`, `frontend/src/telemetry.js` | GA4 instrumentation and privacy-safe logging |
| `backend/test/` | Authentication, ownership, OAuth state, polling, image limits, and error checks |
| `scripts/doctor.mjs` | Configuration readiness check |
| `Dockerfile` | Manual build/deployment foundation; no automatic pipeline |

See [API contracts](docs/api.md), [architecture and later modules](docs/architecture.md), [manual deployment](docs/deployment.md), and [Sprint 1 acceptance evidence and limits](docs/sprint-1.md).

## Verified on October 27

Both enrolled Google accounts completed deployed Firebase sign-in, server identity verification, separate Photos consent, Picker selection of a newly uploaded sample, backend image-byte retrieval, and a 1536 × 1024 preview. Sign-out cleared photos and saved layout state. The final Cloud Run revision is `roomwise-00004-xww`; 13 automated tests pass. See [the acceptance log](docs/sprint-1.md) for the distinction between live checks and provider fixtures.

OAuth remains in **Testing**. The education and personal test accounts are enrolled; add the instructor’s exact Google account before a demonstration. The deployed app requests access only to selected Photos items.

## Source and scope

The frontend was copied from [CS651-Project1-Part3](https://github.com/LinnKhantCho2002/CS651-Project1-Part3), commit `62cbaa9219ada695c1e22488b97cb237e9cc9e82`. The original room canvas, furniture controls, measurement panel, shared components, static content, and assets are retained. The guest credential form is replaced with Firebase sign-in. The original source README and asset attribution are retained in [project1-source.md](docs/project1-source.md). Project 1 descends from Sean Farmer's Launchpad starter.

The Sprint 2 integration adds fresh voice capture, actual Gemini photo/audio analysis, reviewed corrections and account-owned Firestore CRUD alongside the original editor. [Current API](docs/api.md#sprint-2-implemented-contract), [Sprint 2 verification](docs/sprint-2.md), and [required wiki source pages](docs/wiki/README.md) distinguish implementation from remaining live-user, Analytics-console and documentation-access gates. ADK suggestions are available when enabled; immutable per-project [plan history](docs/plan-history.md) supports saving, viewing and reopening versions.

Photo tokens and Picker sessions currently live in process memory. They expire on restart and are unsuitable for multiple backend instances. Do not treat this as durable storage or a production deployment. Credentials, OAuth tokens, raw media, and local environment files must stay out of Git and logs.

## Photo-estimated editable layout

The review screen can now build an editable starting layout from photo placement estimates, confirmed room/door geometry and corrected furniture sizes. The original estimate remains available for comparison. Existing Firestore saving persists the current layout and starting snapshot; Vertex/ADC and analytics continue through the integrated Sprint 2 services. See [photo layout](docs/photo-layout.md) for the workflow and estimate boundary.

## Suggested arrangements

The signed-in editor can preview a suggested arrangement from the current room and reviewed goals, compare it, explicitly apply or undo it, then save through existing project storage. The official ADK workflow uses the same Vertex/ADC model and independent geometry checks. Enable `PLANNING_ENABLED=true` when ready; see [layout suggestions](docs/layout-suggestions.md) for setup, limits and live-verification scope.

## Explanation agent

Suggested placements include plain-language reasons linked to the exact reviewed requirements and checked coordinates. Saved plan versions preserve those links. See [RW-26 design, compatibility and verification](docs/explanation-agent.md).
