# Analytics+Logging

## Google Analytics

Roomwise switched to standalone GA4 property `565181923`, web stream `16371078052`, measurement ID `G-CBN54L7TCT` on November 18, 2026. The property reports in Pacific time. Roomwise initializes Google's `gtag.js` in the browser and sends server events from Express using GA4 Measurement Protocol and Node's `fetch`. The Measurement Protocol secret comes from Secret Manager as `GA4_API_SECRET`. The Cloud Run service account has property-level Viewer access for the Data API.

Open **Analytics** from the signed-in Roomwise workspace. Set `ANALYTICS_DASHBOARD_ENABLED=true` to enable dashboard access. Set `ANALYTICS_VIEWER_EMAILS` to a comma-separated list of team Google sign-in addresses. Roomwise verifies the Google sign-in and email through Firebase before granting dashboard access, including on first sign-in. Existing app administrators and the UID in `ANALYTICS_VIEWER_UID` also have access. Set `GA4_PROPERTY_ID` for the Google Analytics section. The runtime service account requests the `analytics.readonly` scope. A GA4 property administrator can add that service account as a property Viewer.

The dashboard shows Roomwise activity recorded by Cloud Run separately from Google Analytics reports. Firestore stores date buckets with counts of successful actions and no user or project identifiers. Counts begin at deployment, group by UTC day, and include any verification actions performed on the live app. GA4 historical totals follow the property time zone and realtime event counts cover the last 30 minutes. A GA4 reporting error does not remove the Roomwise counts or appear as zero Google Analytics traffic.

Client instrumentation covers sanitized page visits, signed-in workspace usage, selected-photo imports, completed recordings, analysis starts/failures, reviewed layouts, and save starts. Server instrumentation records workflow milestones and emits `gemini_api_call` for each attempted photo, audio, or ADK model call, with its operation and outcome. Server GA4 delivery uses valid browser client and session IDs. A browser blocking analytics therefore also prevents that session's correlated server events. Roomwise still records structured Cloud Logging entries for those provider calls.

Use separate daily plots for these GA4 metrics. Record the observation dates and traffic recruitment method. Label known QA activity and explain any test traffic that could not be isolated, especially when interpreting small counts. Use the professor's plot, trend interpretation, and limitations subsections in the final PDF.

| Metric | Definition | Limit |
| --- | --- | --- |
| Daily active users | GA4 active users for each Pacific date | A user can appear on multiple days. Browser privacy controls and multiple devices affect coverage. |
| Daily completed analyses | Count of `analysis_completed` events by date | Includes repeat analyses and excludes attempts that fail before saving. |
| Daily project saves | Count of `project_saved` events by date | Includes updates and repeat saves. It measures save actions, not unique projects or people. |

## Google Logging

### Frontend implementation

The React [error reporter](../../frontend/src/telemetry.js) classifies failures and posts the category and workflow stage through the authenticated [API client](../../frontend/src/auth.jsx). Express validates and rate-limits `POST /api/client-errors` before recording a structured `frontend_error`. A deployed test produced a `projects` error after a stale project returned 404, then recovered when the project list refreshed. [Frontend Cloud Logging sample](../evidence/sprint-2/client-error-logging.json)

### Backend implementation

Express logs route templates, response status, request IDs, and duration. Provider logs record the operation, outcome, and duration for Google sign-in and Photos OAuth token exchanges, Photos Picker and image requests, and Gemini photo, audio, and ADK calls. Gemini successful response logs include token counts. Logs exclude media, prompts, transcripts, OAuth credentials, and project content. [Telemetry code](../../backend/src/services/telemetry.js)

The final Analytics&Logging PDF still needs figures and interpretations from recruited-user traffic, representative log excerpts, and publication on the GitHub Wiki.
