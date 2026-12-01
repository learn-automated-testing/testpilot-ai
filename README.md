# TestPilot AI

Example project for the course **[TestPilot AI: Exam Prep for the Claude Certified Architect – Foundations](https://learnautomatedtesting.com/courses/claude-certified-architect-foundations/)** on learnautomatedtesting.com.

TestPilot AI is a QA assistant built on the Claude API. It reads a failed test run, classifies every failure as a product bug, test bug, flaky test, environment problem or unknown, and returns a verdict with evidence that is validated against a schema before anything acts on it.

The app is deliberately small. What matters is the architecture around it: during the course it grows from one API call into tools, an MCP server, subagents, gates and human review.

> Independent training material. Not affiliated with or endorsed by Anthropic.

## Quick start

```bash
git clone https://github.com/learn-automated-testing/testpilot-ai.git
cd testpilot-ai
npm install
cp .env.example .env   # add your ANTHROPIC_API_KEY
npm run check          # typecheck + tests, no API key needed
npm run triage         # triage fixtures/runs/run-1042.json with Claude
```

Example output (your wording will differ):

```text
Run run-1042 on main: 5 failed of 7 tests

checkout › applies a 10% discount code
  product_bug (confidence 0.90)
  The discount code is accepted but the total is not reduced.
  next: File a bug against the pricing refactor in commit 8f3c2a1.
```

## What is where

| File | What it does | Module |
|---|---|---|
| `src/types.ts` | The test run export format | 2 |
| `src/runs.ts` | Load runs, select failures, failure rate | 2 |
| `src/prompt.ts` | System prompt and XML-structured message | 2, 3 |
| `src/schema.ts` | Triage output schema: output format and validator in one | 2, 7 |
| `src/triage.ts` | The one call to Claude, with validation | 2 |
| `fixtures/runs/` | `run-1042`: one failure per category; `run-1099`: a red pipeline with 40 failures | 2, 3, 5, 7 |
| `tests/` | Vitest tests with a fake client (no API calls) | all |
| `AGENTS.md`, `CLAUDE.md` | Context for coding agents | 6 |
| `.github/workflows/checks.yml` | CI gate | 6 |

## Commands

| Command | What it does |
|---|---|
| `npm run check` | Typecheck and tests; also runs in CI |
| `npm test` | Tests only (Vitest) |
| `npm run triage -- <run.json>` | Triage a run with Claude (default: `fixtures/runs/run-1042.json`) |
| `npm run triage:tools -- [run.json] [--mcp] [--only t-004]` | Triage with tools, in-process or via the MCP server |
| `npm run mcp` | Start `testpilot-mcp` on stdio (Claude Code starts it via `.mcp.json`) |
| `npm run team -- [run.json] [--sdk]` | The triage team on `run-1099` (default); `--sdk` runs the specialists on the Agent SDK |
| `npm run trace -- [traces/<id>.jsonl] [--test t-031]` | What a team run did for one test: agents, tools, durations, gates, the evidence behind the verdict |

Set `TESTPILOT_MODEL` in `.env` to try another model.

## Exercises and solutions

The `main` branch is the starting point. Exercises are in [docs/exercises.md](docs/exercises.md). Worked solutions are on branches; compare one with `git diff main..<branch>`:

| Branch | Lesson |
|---|---|
| `solution/lesson-09-structured-output` | 9: severity in the schema, test first |
| `solution/lesson-10-flaky-guard` | 10: a rule enforced in code, with one retry |
| `solution/lesson-11-ask` | 11: `npm run ask`, follow-up questions |
| `solution/lesson-18-eval` | 17–18: golden set and `npm run eval`; the base for lessons 19–22 |
| `solution/lesson-31-mcp-server` | 24–31: toolbox, agent loop, scripted-model tests, `testpilot-mcp` and `.mcp.json` |
| `solution/lesson-40-triage-team` | 34–40: a triage team on `run-1099`: grouping, plan check, briefs, hand-off schemas, conflicts, the bug-writer gate, not-triaged; specialists via the Messages API or the Agent SDK |
| `solution/lesson-52-claude-code` | 42–52: Claude Code setup: rules, a skill, permissions, hooks, a reviewer agent, a headless CI review; `docs/claude-code-demo.md` |
| `solution/lesson-60-reliability` | 54–60: gates, escalation rules, a case file, evidence checks, injection cases and tracing (`npm run trace`) |

More solution branches are added as the course grows.

## Requirements

- Node.js 22.18 or newer (or 24.11 or newer)
- An Anthropic API key from the Claude Console
- Claude Code for modules 6 and 8
