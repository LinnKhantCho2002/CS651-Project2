# Requirements integration checks

The original reviewed-project fixtures come from [PR #50](https://github.com/LinnKhantCho2002/CS651-Project2/pull/50). The integration uses the ADK workflow from [PR #51](https://github.com/LinnKhantCho2002/CS651-Project2/pull/51) for both saved requirements and layout suggestions.

`npm run test:requirements` exercises the fixtures, the real ADK runner with an injected model, and the project store through fixture Firestore transport. Cloud acceptance is tracked in [#41](https://github.com/LinnKhantCho2002/CS651-Project2/issues/41).
