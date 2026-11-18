# Requirements-agent local verification

These checks are local and credential-free. The ADK integration test uses a
mocked agent response; no live Firestore or Vertex AI access is claimed here.

## Commands and results

```sh
npm run check
# build passed
# backend: 28 passed
# frontend: 10 passed

npm run test:requirements
# 5 tests passed

.tools/adk-venv/bin/python -c "from agents.requirements_agent.agent import create_agent; print(type(create_agent()).__name__)"
# LlmAgent
```

The backend integration test named `requirements action reads the saved reviewed
project and persists a mocked ADK result` verifies that the authenticated saved
project is the agent input and that only the generated requirements field is
updated. The Python tests cover normal `ready`, contradictory
`needs_resolution`, blank-line source indexes, non-conflicting retain/remove
items, incomplete measurements, and a valid 1,000-character input line.
