# Requirements agent fixtures

These reviewed project fixtures originated in [PR #50](https://github.com/LinnKhantCho2002/CS651-Project2/pull/50). Run `npm run test:requirements` to check the consolidated Node implementation against both fixtures without cloud credentials.

The workspace requirements action and the layout planner share the ADK requirements stage in `backend/src/services/planner.js`. The backend preserves references to the reviewed inputs, reports conflicts, and checks that the review still matches before saving generated requirements. The ordinary project write schema accepts reviewed inputs and the server manages the derived result.
