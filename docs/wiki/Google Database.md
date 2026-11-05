# Google Database

Firestore Native, Standard edition, `(default)` database in `us-west1`, project `roomwise-cs651-lcho`. Created November 5 with database deletion protection. Client security rules deny all access; Express uses runtime IAM and verified Firebase identity.

- `users/{verifiedUid}/projects/{projectId}` stores the layout, reviewed inventory/audio/confirmed geometry and timestamps.
- `users/{verifiedUid}/projects/{projectId}/analyses/{analysisId}` retains the immutable original structured analysis and model provenance.
- `users/{verifiedUid}/analyses/{analysisId}` stages unsaved structured results for 24 hours. Active TTL cleanup uses `expiresAt`; physical removal can lag. Saving atomically moves the original to the project.
- `analysisUsage/{UTC-date}` contains bounded daily counters and hashed user references for paid-call limits.

Queries: owned projects ordered by `updatedAt` descending (at most 100); direct owned project/analysis lookup; transactional saves and counter reservations. Updates atomically retain original results separately from corrections. Deletion marks the project, removes child analyses, then removes the parent, retaining retryability on child cleanup failure. No raw photos, audio, OAuth tokens or provider URLs are persisted.

[API](../api.md) · [Store implementation](../../backend/src/services/projects.js) · [Live synthetic-owner CRUD evidence](../evidence/sprint-2/live-services.json) · [Database console](https://console.firebase.google.com/u/1/project/roomwise-cs651-lcho/firestore)

[Real signed-in layout CRUD, database fields and cleanup](../sprint-2.md#deployed-application-check) were checked on November 5. Full reviewed photo/audio results for two actual team members remain a separate acceptance gate.
