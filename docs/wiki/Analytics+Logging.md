# Analytics+Logging

GA4 property `562521546`, web stream `16280882944`, measurement ID `G-12LKJ40XJS` is linked to Firebase. All optional account sharing was disabled during setup. The university account is blocked from opening the Analytics console by Workspace policy, so the private server Measurement Protocol secret and report access remain blocked.

Client instrumentation covers sanitized page visits, signed-in workspace usage, analysis starts/failures and save starts. Server instrumentation sends analysis completion, project saves/opens/deletes when the private secret and valid browser client/session IDs are configured. Cloud Run captures structured JSON logs for API outcomes, Google Photos/Gemini calls, latency, model token usage and authenticated frontend error categories. Neither analytics nor logs intentionally include room content, email, account IDs, project names or raw media.

Planned real-traffic metrics:

| Metric | Definition | Limit |
| --- | --- | --- |
| Active/total users | GA4 browser users and engaged sessions over a named date range | Browser identifiers are not an exact count of people; report test traffic separately |
| Analysis completion rate | `analysis_completed` / `analysis_started` | Requires server secret and correlated real events |
| Reviewed save rate | `project_saved` with `has_analysis=true` / `analysis_completed` | Count a clearly defined window; repeated saves can exceed unique analyses |
| Repeat project use | Returning users/project opens across sessions | Needs multiple authentic sessions/days |

The final Analytics+Logging PDF, real traffic, at least three interpreted metrics, screenshots and comparison remain pending. Synthetic fixtures and provider smoke tests must not be presented as organic usage or a completed analytics report. [Evidence](../evidence/sprint-2/analytics-property.json)
