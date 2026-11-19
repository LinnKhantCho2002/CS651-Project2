# Manual deployment and current service

The frontend and Express API are deployed together at **https://roomwise-348532082235.us-west1.run.app**. The current Sprint 2 deployment was performed manually on November 5, 2026; no CI/CD or automatic deployment pipeline was added.

| Setting | Current value |
| --- | --- |
| Project / region | `roomwise-cs651-lcho` / `us-west1` |
| Service / ready revision | `roomwise` / `roomwise-00006-pas` |
| Image | `us-west1-docker.pkg.dev/roomwise-cs651-lcho/roomwise/app:sprint2-20261105-v3` |
| Runtime | Linux amd64, Node 24, nonroot container |
| Capacity | 1 GiB, 1 CPU, concurrency 8, request timeout 120 seconds |
| Scaling | Minimum 0, maximum 1, request-based CPU |
| Service account | `roomwise-runtime@roomwise-cs651-lcho.iam.gserviceaccount.com` |
| Secrets | `roomwise-photos-client-secret`, `roomwise-google-signin-client-secret` |

[Recorded status/HTTP checks](evidence/sprint-1/cloud-run-status.json) include the revision, traffic and readiness. Static/editor/privacy/config/health return 200; protected `/api/me` rejects missing and invalid Firebase tokens with 401. Real identity and Photos checks are in [Sprint 1 acceptance](sprint-1.md).

## Local container

```sh
docker build --platform linux/amd64 -t roomwise:local .
docker run --rm -p 8080:8080 --env-file .env roomwise:local
```

A host credential path does not exist inside the container. For configured local authentication, mount the external ADC credential file read-only and set `GOOGLE_APPLICATION_CREDENTIALS` to its container path. Never COPY credentials into the build context/image. Use a different host port if 8080 is occupied and align `APP_ORIGIN` plus both OAuth callbacks.

## Repeat a manual deployment

Use the education account and always pass `--project=roomwise-cs651-lcho`; do not rely on the CLI's global default. Verify available credits and authorization before increasing spend. The existing approval permits up to $5 of education credits for this Sprint 2 integration/deployment/testing. Zero minimum instances and one maximum instance reduce usage; they are not a hard billing cap. Billing can lag, and no exact cost total is claimed here.

1. Build/push a uniquely tagged Linux amd64 image to the existing `roomwise` Artifact Registry repository. Local Docker builds avoid Cloud Build usage.
2. Prepare an **external, ignored** YAML file containing only the public runtime values from `.env.example`: Firebase web config, `APP_ORIGIN`, both client IDs, both exact redirect URIs, Firestore/Gemini enable flags, model/project/location, daily analysis limit and the public GA4 measurement ID. Keep secrets in Secret Manager.
3. Deploy manually, substituting your new image tag and external environment-file path:

```sh
gcloud run deploy roomwise \
  --project=roomwise-cs651-lcho --region=us-west1 \
  --image=us-west1-docker.pkg.dev/roomwise-cs651-lcho/roomwise/app:YOUR_TAG \
  --service-account=roomwise-runtime@roomwise-cs651-lcho.iam.gserviceaccount.com \
  --env-vars-file=/absolute/path/outside/git/public-env.yaml \
  --update-secrets=GOOGLE_PHOTOS_CLIENT_SECRET=roomwise-photos-client-secret:latest,GOOGLE_SIGN_IN_CLIENT_SECRET=roomwise-google-signin-client-secret:latest \
  --min-instances=0 --max-instances=1 --memory=1Gi --cpu=1 --concurrency=8 --timeout=120s \
  --no-traffic --tag=sprint2-check
```

4. Verify the candidate health, public configuration and protected-route rejection, plus runtime service-account access, before updating normal traffic. Remove the temporary check tag after promotion.

The existing public-service IAM is preserved. The public frontend is intentional; protected application APIs still verify Firebase identity. The runtime account uses attached ADC, Firebase Authentication Viewer, Datastore User, Vertex AI User, and secret-level accessor grants for the two secrets. No JSON service-account key is embedded. Application errors omit provider payloads and queries. The Cloud Logging `_Default` sink excludes only this service's auth/Photos callback request URLs so OAuth codes are not retained there; other request/application logs remain available.

## Callback and post-deploy checklist

Firebase authorized domains include `localhost`, `127.0.0.1`, the Firebase domains, and the actual Cloud Run hosts. Google identity and Photos use separate web clients:

- Identity: `http://localhost:8080/api/auth/callback` and `https://roomwise-348532082235.us-west1.run.app/api/auth/callback`.
- Photos: `http://localhost:8080/api/photos/oauth/callback` and `https://roomwise-348532082235.us-west1.run.app/api/photos/oauth/callback`.

Keep `APP_ORIGIN` aligned and use Secure cookies on HTTPS. After deployment, verify readiness/traffic, health/static/privacy, invalid-token rejection, Google sign-in, explicit Photos consent, real selected-image bytes and cleanup. Reconnect Photos because deployments lose process-local state. The store is unsuitable for multiple instances or durable connections; implement a shared encrypted store before scaling. Existing lab projects and the Project 1 AWS site were not migrated.

## November 5 verification

[Current revision/traffic](evidence/sprint-2/cloud-run-status.json) records 100% on `roomwise-00006-pas`. The candidate was first deployed with zero normal traffic; health and protected-route rejection were checked before promotion. Existing OAuth secrets, public-service IAM and callbacks were preserved. Temporary check tags/job were removed. No Cloud Build API, Actions workflow or webhook automates deployment.

[Runtime service-account check](evidence/sprint-2/runtime-service-account.json) proved native ffprobe decoding, Firestore access/cleanup and actual Gemini photo inference using production ADC. [Signed-in browser checks](evidence/sprint-2/deployed-browser.json) proved actual account-owned project create, reload/reopen, update, database-console fields and cleanup. A controlled stale-project 404 produced a safe frontend error in [Cloud Logging](evidence/sprint-2/client-error-logging.json), followed by a successful project-list refresh. Only the newly created verification record was removed.

At the November 5 check, the university Analytics-console restriction prevented GA4 server verification. The November 18 cutover restored browser collection, Measurement Protocol delivery, and dashboard reporting on a standalone property. See the [current analytics setup](wiki/Analytics%2BLogging.md). Photos connections are ephemeral and require reconnecting after deployment.

## Suggested layout rollout

The planner uses the existing image, Vertex/ADC and Firestore IAM. The Dockerfile includes `shared/` in both stages. Set `PLANNING_ENABLED=true` when ready for live acceptance; it defaults to false. `PLANNING_DAILY_LIMIT` defaults to 5 (maximum 10), with 3/account/day and at most three model calls/attempt. Existing Firebase/Photos/Analytics secrets stay unchanged. Test preview, apply/undo, save/reopen, ownership and older-project compatibility after deployment. Fixtures do not establish live layout quality. See [layout suggestions](layout-suggestions.md).

## Plan history retention

History uses existing backend Firestore permissions. Enable TTL on collection group `planningDrafts`, field `expiresAt`, to remove abandoned 24-hour structured suggestion receipts; logical expiry is independently enforced. Saved versions and adopted recommendations remain under the owned project until it is deleted. See [Plan history](plan-history.md) for storage and acceptance checks.
