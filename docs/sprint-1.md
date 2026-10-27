# Sprint 1 acceptance — October 26–November 1, 2026

The October 22–25 sprint was rescheduled on October 27 because no team implementation had occurred. At Linn's request, all eight implementation tasks were completed as a solo catch-up. Original owners and reviewers below remain historical assignments. Acceptance was checked through source review, automated tests, local/container execution, and real deployed two-account browser tests. No teammate review, teammate machine execution, or instructor validation is claimed. The original four-person install and November 1 team-review requirements are replaced for this catch-up by reproducible clean-install checks and the recorded solo acceptance review; a team walkthrough remains a handoff activity.

[Live application](https://roomwise-348532082235.us-west1.run.app) · [Sprint board](https://github.com/users/LinnKhantCho2002/projects/1) · [Milestone](https://github.com/LinnKhantCho2002/CS651-Project2/milestone/1)

| Issue | Original owner / reviewer | Completed acceptance |
| --- | --- | --- |
| [RW-01 #9](https://github.com/LinnKhantCho2002/CS651-Project2/issues/9) | Sean / Shubham | Project 1 source retained; separate packages, root commands, placeholder environment, clean install and container build/runtime verified |
| [RW-02 #2](https://github.com/LinnKhantCho2002/CS651-Project2/issues/2) | Sean / Shubham | Express health and React health indicator; HTTPS Cloud Run frontend/API deployed; secrets bound at runtime; manual deployment documented |
| [RW-03 #3](https://github.com/LinnKhantCho2002/CS651-Project2/issues/3) | Shubham / Sean | Google provider configured; two real Firebase accounts, sign-in/out, identity-only OAuth handoff, recoverable errors |
| [RW-04 #4](https://github.com/LinnKhantCho2002/CS651-Project2/issues/4) | Shubham / Sean | Admin SDK verifies Firebase tokens/revocation; server-derived UID; live distinct identities and HTTP 401 checks; future ownership contract documented |
| [RW-05 #5](https://github.com/LinnKhantCho2002/CS651-Project2/issues/5) | Priyansh / Linn | Separate Photos OAuth/PKCE/browser nonce; real owned Picker sessions; explicit selection; real consent cancellation; instructor enrollment steps documented |
| [RW-06 #6](https://github.com/LinnKhantCho2002/CS651-Project2/issues/6) | Priyansh / Linn | Actual image bytes and previews from both accounts using newly uploaded sample; polling/pagination, ownership, expiration, permission/type/size failure tests |
| [RW-07 #7](https://github.com/LinnKhantCho2002/CS651-Project2/issues/7) | Linn / Priyansh | Existing login/workspace uses Firebase; backend-confirmed account state; refreshed-token retry; account-change/sign-out clears editor and photos |
| [RW-08 #8](https://github.com/LinnKhantCho2002/CS651-Project2/issues/8) | Linn / Priyansh | Connection/select/loading/preview/recovery UI; deployed two-account end-to-end demonstration; screenshots, deployment record, acceptance docs and board closeout |

## Live browser checks — October 27

The education account and separate personal account each completed **deployed Google sign-in → Firebase identity → separate Photos consent → Picker selection → backend retrieval → preview**. The education account also completed the flow locally. Only the project's `sample-room.png` was uploaded/selected; private library images were not selected. The newly uploaded image decoded at 1536 × 1024 in every tested flow. The backend confirmed distinct Firebase UIDs for the two accounts, and the education UID matched across local/cloud origins. Evidence JSON omits UIDs and tokens.

The personal account's deployed edited/saved layout and photo preview cleared on sign-out. The local education account also cleared its imported preview, saved layout, and verified-account marker on sign-out. A canceled education Photos consent returned a recoverable message, followed by a successful reconnect/import. Final revision `roomwise-00004-xww` was reloaded and checked after the final UI cleanup. Earlier complete two-account evidence was captured on revision `roomwise-00003-wb6`; the final revision changes only redundant login/cancel messaging.

- [Two-account live results](evidence/sprint-1/live-flow-verification.json)
- [Final deployment and HTTP checks](evidence/sprint-1/cloud-run-status.json)
- [Final-revision education import](evidence/sprint-1/live-final-edu-import.png)
- [Education import](evidence/sprint-1/live-edu-real-photo-import.png)
- [Personal import](evidence/sprint-1/live-personal-real-photo-import.png)
- [Local sign-out clears state](evidence/sprint-1/local-signout-state-cleared.png)
- [Sign-out clears state](evidence/sprint-1/live-signout-state-cleared.png)
- [Canceled consent recovery](evidence/sprint-1/live-photos-consent-canceled.png)

## Automated and local verification

`npm run check` passes the frontend build and **13 backend tests**. Coverage includes missing/invalid identity, verified UID/admin enforcement, OAuth state/PKCE/browser and OIDC nonces, one-use credential tickets and cookies, cross-account Picker ownership, recommended polling/expiry, paginated selected items, byte retrieval, media type/size limits, disconnect isolation, and callback failures. Provider timeout and HTTP 403 failures are **isolated provider fixtures**, not deliberately induced live Google failures.

A clean dependency install, Docker build, and Node 24 container runtime passed; health/static returned 200 and signed-out protected APIs returned 401. The original editor's furniture movement/tab-local save and mobile login layout were checked. An isolated photo-component browser fixture verified cancel/disconnect cleanup and permission-error recovery. The dependency audit reports zero known vulnerabilities at the recorded check. No teammate's machine was tested.

## Provider and operational limits

- Cloud project `roomwise-cs651-lcho` belongs to the education account/billing account. The personal account is only a second app tester. Authorized operating budget: up to $5 of education credits, not a guaranteed cap; billing totals have not been established.
- OAuth audience remains External/Testing with the two tested users. The instructor has **not** been enrolled or validated because their exact Google account is unknown. Follow [instructor access preparation](setup.md#instructor-access-preparation). Google production verification has not been completed; the personal test-user warning is expected.
- Cloud Run uses zero minimum and one maximum instance. Photos connections, pending sign-in tickets, and sessions are ephemeral. Reconnect after restart/scale-to-zero/deployment; even overlapping revisions do not share state. No durable or production-readiness claim.
- Sign-out/disconnect clears Roomwise's connection; users can separately revoke the app in Google Account permissions. No refresh tokens or raw media are stored persistently.
- Imported photos are previews only. Gemini photo/audio analysis, fresh voice brief capture, ADK planning, Firestore CRUD/history, analytics, and admin tools remain later-sprint work; their API seams return authenticated 501 responses.
- Project 1 and existing lab resources remain intact. No CI/CD, automatic deployment, or scheduled automation was added.

## Course handoff and carryover

This file is the repository's Sprint 1 acceptance/handoff record; it is not a claim that a separate course wiki or Canvas submission has been completed. Preserve genuine board snapshots over time (the course requests at least five), PR/commit links, later database/provider/agent evidence, analytics/logging report, presentation PDF, and the final unlisted team demonstration. Do not manufacture earlier board progress. The team walkthrough and instructor access check remain handoff activities. Plan Sprint 2 only after this closeout; later proposal dates do not automatically shift with Sprint 1.
