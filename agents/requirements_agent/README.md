# Roomwise requirements agent

This is the Issue #41 requirements agent. It converts the reviewed project
contract into traceable `constraints`, `mustHaves`, `preferences`, and
`conflicts` for the later layout and explanation agents.

## Offline verification

The fixture runner needs only Python 3.10+ and makes no network or model calls:

```sh
python3 agents/requirements_agent/cli.py \
  agents/requirements_agent/fixtures/normal.json

python3 agents/requirements_agent/cli.py \
  agents/requirements_agent/fixtures/contradictory.json
```

The normal fixture returns `status: "ready"`. The contradictory fixture returns
`status: "needs_resolution"` and identifies both the retain/remove conflict and
the impossible desk width. Every generated requirement includes `sourcePaths`.

The same checks can be run from the repository root with:

```sh
npm run test:requirements
```

## Live ADK adapter

Install the optional dependency with `python3 -m pip install -r
agents/requirements_agent/requirements.txt`, then load `root_agent` with the
Google ADK tooling. The offline normalizer remains the source-of-truth contract
for fixture verification and must be used to validate any live model output
before it is persisted.

The application runner calls `run_agent`; the backend integration test injects a
mocked ADK response, while the production adapter exposes `root_agent` with the
same deterministic contract tool. This keeps local verification credential-free
and makes the live provider boundary explicit.

## Persistence contract

The result is accepted as the optional `requirements` property of a saved
Roomwise project. The existing authenticated project GET returns that property,
so layout and explanation agents can consume the same reviewed requirements
without reading raw media or unreviewed model output.

For a saved authenticated project, **Generate requirements** invokes
`POST /api/projects/:id/requirements`. The backend loads the owner-scoped
project, passes its reviewed inputs to the runner, validates the output, and
saves the result back to that project. This is the live project path; fixtures
remain only for repeatable offline verification.
