# TestPilot toolbox

The tools TestPilot's agent loop can call (module 4). Four read, one writes, and the write only proposes.

| Tool | Purpose | Input | Output (example) | Kind |
|---|---|---|---|---|
| `get_test_history` | Has this test failed before, and how often? | `runId`, `testId`, `runs?` (1–50, default 20) | `{ "runs": 5, "failures": 2, "failureRate": 0.4 }` | read |
| `read_log` | What does the full log say around the failure? | `runId`, `testId`, `around?` (5–200 lines) | `{ "lines": [...], "omitted": 12 }` | read |
| `get_commit_diff` | What changed in the commit? Only `src/`, `tests/`, `docs/` | `commit`, `path?` | `{ "message": "...", "files": [{ "path", "diff" }] }` | read |
| `search_issues` | Is there already a ticket? | `query` | `{ "matches": [{ "id": "QA-118", "status": "open" }] }` | read |
| `create_issue` | Propose a ticket for a confirmed product bug | `testId`, `errorSignature`, `title`, `body`, `evidence[]`, `labels[]` | `{ "status": "proposed" }`, never a created ticket | **write (proposal only)** |

`submit_verdict` is not in this list on purpose: it only exists inside TestPilot's loop, so it is not served over MCP.

## Errors

Every tool returns problems as a result the model can act on, never as a crash:

| `error` | Example | `retryable` |
|---|---|---|
| `not_found` | No log for run-1042/t-006 | false |
| `validation` | `runs: 500` | true, after fixing the input |
| `permission` | Diff of `infra/secrets/` | false |
| `transient` | CI did not answer after 3 attempts (retried in code first) | true |

An empty result, such as a history without failures, is a normal result.

## Data

In this repository the tools read fixtures through `FixtureStore` (`src/tools/store.ts`): runs from `fixtures/runs/`, full logs from `fixtures/ci/logs/`, commits from `fixtures/ci/commits/`, issues from `fixtures/ci/issues.json`. In production you replace the store, not the tools.
