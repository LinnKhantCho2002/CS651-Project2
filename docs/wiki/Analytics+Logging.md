# Analytics+Logging

GA4 property `562521546`, web stream `16280882944`, measurement ID `G-12LKJ40XJS` is linked to Firebase. The deployed tag sends browser events. The university account cannot open the Analytics console, and the Cloud Run service account needs Viewer access on the linked property. An authorized GA4 property editor can create a Measurement Protocol secret. Keep it in Secret Manager and bind it to `GA4_API_SECRET` on Cloud Run.

Open **Analytics** from the signed-in Roomwise workspace. Set `ANALYTICS_DASHBOARD_ENABLED=true` to enable dashboard access. Set `ANALYTICS_VIEWER_EMAILS` to a comma-separated list of team Google sign-in addresses. Roomwise verifies the Google sign-in and email through Firebase before granting dashboard access, including on first sign-in. Existing app administrators and the UID in `ANALYTICS_VIEWER_UID` also have access. Set `GA4_PROPERTY_ID` for the Google Analytics section. The runtime service account requests the `analytics.readonly` scope. A GA4 property administrator can add that service account as a property Viewer.

The dashboard shows Roomwise activity recorded by Cloud Run separately from Google Analytics reports. Firestore stores date buckets with counts of successful actions and no user or project identifiers. Counts begin at deployment, group by UTC day, and include any verification actions performed on the live app. GA4 historical totals follow the property time zone and realtime event counts cover the last 30 minutes. A GA4 reporting error does not remove the Roomwise counts or appear as zero Google Analytics traffic.

Client instrumentation covers sanitized page visits, signed-in workspace usage, selected-photo imports, completed recordings, analysis starts/failures, reviewed layouts, and save starts. Server instrumentation sends successful analysis, project, requirements, and plan events when the private secret and valid browser client/session IDs are configured. Cloud Run captures structured JSON logs for API outcomes, Google Photos/Gemini calls, latency, model token usage and authenticated frontend error categories. Neither analytics nor logs intentionally include room content, email, account IDs, project names or raw media.

Planned real-traffic metrics:

| Metric | Definition | Limit |
| --- | --- | --- |
| Active/total users | GA4 browser users and engaged sessions over a named date range | Browser identifiers are not an exact count of people; report test traffic separately |
| Analysis completion rate | `analysis_completed` / `analysis_started` | Requires server secret and correlated real events |
| Reviewed save rate | `project_saved` with `has_analysis=true` / `analysis_completed` | Count a clearly defined window; repeated saves can exceed unique analyses |
| Repeat project use | Returning users/project opens across sessions | Needs multiple authentic sessions/days |

The final Analytics+Logging PDF, real traffic, at least three interpreted metrics, screenshots and comparison remain pending. Synthetic fixtures and provider smoke tests must not be presented as organic usage or a completed analytics report. [Evidence](../evidence/sprint-2/analytics-property.json)
