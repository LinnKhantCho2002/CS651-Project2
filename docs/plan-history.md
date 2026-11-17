# Saved plan versions

Plan history keeps immutable snapshots inside the signed-in user's saved project. Open **My saved layouts** to save/open projects and view the selected project’s **Plan versions** in the same place. Each saved project has a **History** button that selects that project and opens its versions directly. The editor’s **Save / view layouts** shortcut opens this screen. The old tab-only preview and separate Plan history tab are removed. Enter an optional label and choose **Save plan version**. This appends a version and updates the current project together. Ordinary **Update project** does not create a version.

Each version records the room dimensions, furniture sizes/positions/rotations, reviewed analysis reference, original layout metadata if present, server timestamp and sequence number, rectangular geometry warnings, and any server-generated suggestion explanation/action checklist. Versions are ordered newest first, with 20 per page and **Load older versions**. Legacy saved projects can save their existing arrangement without rebuilding or adding fabricated layout metadata.

**View version** displays a read-only snapshot. **Open this version in editor** asks before replacing unsaved editor/media inputs. Opening does not write to Firestore. Save the project or save a new version to keep the restored arrangement. Earlier versions never change. Deleting the project explicitly deletes its versions, adopted recommendations and original analyses; individual versions have no edit/delete route.

## API and storage

All endpoints require a verified Firebase identity and use the existing Firestore configuration. Planning can be disabled while history remains usable. Clients cannot select a UID or submit explanation/validation/timestamp/sequence metadata.

| Method and path | Contract |
| --- | --- |
| `POST /api/projects/:projectId/plans` | Strict `{requestId, label?, project}`; 201 `{project, version}` |
| `GET /api/projects/:projectId/plans?cursor=:versionId` | `{plans: [{id,number,label,createdAt,source,itemCount}], nextCursor}`; newest sequence first, up to 20 |
| `GET /api/projects/:projectId/plans/:versionId` | `{version}` with full snapshot, explanations and recorded checks |

The normal strict project DTO additionally accepts optional `recommendationId` with reviewed analysis. Versions live under `users/{uid}/projects/{projectId}/plans/{requestId}`. The parent holds `planVersionCount` and `latestPlanId`; ordinary updates preserve both. `project` in the version preserves the parent's saved name. No composite index is needed for the single `number` descending query.

Project update, original analysis/recommendation adoption, counter increment and immutable version creation share a Firestore transaction. The same request ID and exact payload retry returns its original version without changing the project/counter. Reusing an ID for different content returns 409 `PLAN_VERSION_CONFLICT`. The browser retains an ID for failed saves while the payload/label is unchanged. After reload, inspect history before retrying an uncertain save. Deletion's parent tombstone fences new writes and allows cleanup to be retried after a partial failure.

## Suggestion provenance and retention

Successful `POST /api/plans` stores a server-owned structured receipt at `users/{uid}/planningDrafts/{recommendationId}`. It contains the generated result, analysis/project reference and a fingerprint of its applied inputs, with a 24-hour expiry. This receipt does not update the project or create a plan version. No additional media is saved.

An explicit project/version save adopts an eligible owned receipt into `projects/{projectId}/recommendations/{recommendationId}`, preserving it beyond staging expiry. Missing, expired, mismatched or foreign receipts are rejected before project writes. Version explanations are copied from this server receipt, never from browser text. If furniture/geometry/reviewed planning goals differ from the original suggestion, the snapshot is marked `editedSinceSuggestion`; the screen explains that its reasons describe the original suggestion. Snapshots record current conflicts rather than silently correcting the user's arrangement.

Deployment: configure a Firestore TTL policy on the **planningDrafts** collection group, field **expiresAt**, as with the staged **analyses** collection group. Logical expiry is enforced even before TTL cleanup, but physical removal of abandoned receipts requires this cloud policy. Adopted recommendations/versions have no expiry and remain until project deletion. This implementation does not configure TTL in the team's cloud project. Existing backend IAM continues to protect access; no new API key, OAuth scope or environment variable is needed.

Analytics add `plan_version_save_started`, `plan_version_saved` (broad source/edit/first-version outcomes only) and `plan_version_opened`. Names, layout positions, transcript and explanation text are excluded.

## Verification boundary

Backend tests exercise actual ProjectStore transactions through a fake Firestore transport: immutability, retry/conflict, ownership, pagination, source receipt adoption/expiry, legacy snapshots and retryable deletion. Browser fixtures exercise saving/opening versions, explanation/edit notices, account cleanup and mobile layout. They make no paid model requests, private media uploads or live Firestore writes. Cloud deployment, TTL setup and a real two-account save/reload check remain team acceptance tasks.
