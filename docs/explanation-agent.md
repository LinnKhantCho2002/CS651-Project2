# RW-26: explanations linked to reviewed requirements

Implements the code portion of [RW-26 #43](https://github.com/LinnKhantCho2002/CS651-Project2/issues/43). Owner: Sean; proposed reviewer: Priyansh. The existing Requirements → Layout → Explanation ADK workflow and Vertex/ADC configuration are retained. No additional model call or credential is introduced.

## Behavior and acceptance mapping

| Criterion | Implementation |
| --- | --- |
| Explain specific requirements and placements | The explanation agent returns one reason per furniture ID and references 1–4 reviewed requirement IDs. The workspace displays each reason, the original reviewed requirement statements and the actual suggested X/Y/rotation. |
| Display alongside the generated layout | `RecommendationPanel` displays the checked before/after plans and `PlacementReasons`, followed by moving steps, tradeoffs and unresolved requests. |
| Avoid invented requirements | The server builds the requirement catalogue directly from `reviewedRequirements(review)`. It rejects unknown/duplicate references, missing/extra/duplicate furniture explanations and blank required text. Model-generated requirement summaries, layout-agent reasons and unrounded candidate coordinates are not used as explanation evidence. Goal labels and unmet-request labels come from the actual reviewed input. |
| Save with the generated layout | The server-issued recommendation receipt includes requirement statements, source paths and links. Explicit project saving adopts the receipt; explicit version saving snapshots the explanation and links. The saved-version view uses the same placement-reasons component. |

The explanation model receives reviewed source entries, the room/door, original items and **validated** candidate items. Its schema is in `backend/src/services/explanations.js`; ADK orchestration remains in `planner.js`. Returned text cannot change furniture positions, sizes, shapes or membership. Geometry is checked before the explanation stage runs.

References establish provenance, not the truth of arbitrary natural-language prose. The prompt requires plain language, honest uncertainty, no claims about unspecified windows/lighting/accessibility/safety, and unresolved references for requests that cannot be established as satisfied. Human/provider acceptance must still check semantic accuracy. A referenced natural-light request alone is not evidence of a window's position or lighting quality.

## Model and API contract

The model returns `{summary, changes: [{itemId, reason, requirementIds}], steps, tradeoffs, unmetRequirementIds}`. Steps must contain at least one nonblank item; if no furniture needs moving, the model should say to keep the checked arrangement. The server resolves references and emits the existing plan API with:

```json
{
  "requirements": [
    {"id": "goals-0", "statement": "Clear doorway", "sourcePaths": ["review.audio.goals[0]"]}
  ],
  "changes": [
    {"itemId": "desk", "reason": "The desk position leaves the reviewed doorway area clear.", "requirementIds": ["goals-0"]}
  ]
}
```

These are additions to the existing plan fields. Source paths are stored for review/provenance; users see the human-readable statements. Unknown-reference failures return 502 `INVALID_EXPLANATION_RESPONSE`; malformed model output also fails closed. There is no repair/retry loop and no automatic project overwrite.

Old saved recommendations without `requirements` or `requirementIds` remain readable and savable. New linked results require both. Editing a suggested layout or its reviewed source retains the original explanation with the existing edited-after-suggestion notice in version history. Suggested positions shown there refer to the original checked suggestion, not subsequent edits.

## Automated verification

Run `npm run check`. Tests exercise the real ADK runner with injected model responses, including source-linked reasons, rounded checked positions, model-invented goals not becoming user requirements, unknown references, missing/extra/duplicate furniture and malformed explanation output. Existing ownership, cancellation, quotas, polygon footprint geometry, Analytics, CRUD and legacy compatibility tests remain enabled.

Persistence tests use the actual ProjectStore with fixture Firestore transport. Client parser tests cover preservation and rejection of invalid links. `frontend/test/sprint2-smoke.mjs` runs headless browser checks with isolated authentication and synthetic media, verifies linked reasons beside the suggested plan and after saving/reopening a version, and checks mobile width. Those checks do not establish live provider quality or two-real-user acceptance.

## Real verification required before moving #43 to Done

1. Run the updated app locally or deploy the reviewed change. Use Chrome and the existing team configuration with `PLANNING_ENABLED=true`.
2. Analyze a real room with fresh voice goals, review the inventory and confirm actual measurements. Generate a suggestion.
3. Check **Why these placements** next to the suggested layout. For each item, compare its reason with the displayed reviewed requirement and actual suggested position. Reject explanations that invent a request, window, fixture or measured clearance.
4. Check moving steps, tradeoffs and unresolved goals. If testing a natural-light request without window evidence, verify it is treated as uncertain/unresolved rather than claimed as achieved.
5. Apply the suggestion, save the project and a named plan version. Refresh, reopen the project, choose **History**, and view the version. Confirm that the same reasons, requirements, positions and checklist remain. An edited version should retain the original explanation with its edit notice.
6. Attach the implementation commit/PR and genuine screenshots/provider/browser evidence to #43 for Priyansh's review. Keep fixture evidence, real provider output, deployed browser verification and instructor access distinct. This document does not claim those live checks have happened.
