# TestPilot AI – context for coding agents

TestPilot AI is a QA assistant built on the Claude API. It reads failed test runs, classifies each failure (product bug, test bug, flaky, environment, unknown) and returns a validated verdict with evidence. It is the example project for the course on learnautomatedtesting.com, so code must stay small and readable: learners read every file.

## Commands

- `npm run check` – typecheck and tests. Run it before you say a task is done.
- `npm test` – Vitest only.
- `npm run triage -- <run.json>` – real triage against the API (needs `ANTHROPIC_API_KEY` in `.env`; costs tokens, do not run it in a loop).
- `npm run eval`, `npm run triage:tools`, `npm run team` – also call the API and cost tokens. Ask before running them.

## Structure

- `src/types.ts` – the test run export format.
- `src/runs.ts` – loading runs and pure helpers. No API calls here.
- `src/schema.ts` – the triage output schema. It is both the output format sent to Claude and the validator; change it in one place only.
- `src/prompt.ts` – system prompt and message builder. Evidence always goes inside XML tags.
- `src/triage.ts` – the one function that calls Claude.
- `src/cli.ts` – command-line entry point.
- `src/tools/`, `src/agent.ts`, `mcp/server.ts` – the toolbox, the agent loop and the MCP server (module 4).
- `src/team/` – the triage team: grouping, specialists, coordinator (module 5).
- `src/eval.ts`, `scripts/eval.ts`, `fixtures/golden/` – the golden set and `npm run eval` (module 3). Golden labels are protected: see `.claude/rules/golden.md`.
- `fixtures/runs/` – example test runs. One failure per category; keep it that way when you add cases.
- `tests/` – Vitest tests. They use a fake client and never call the real API.

## Rules

- Tests never call the real API. Inject a fake `MessagesClient`.
- Never trust model output without validating it against `triageResultSchema`.
- Never commit `.env` or a key, and never print a key in logs.
- Keep functions small and named for what they do; prefer plain code over clever code.

## Writing in this repo

British spelling, short sentences, no marketing language. Explain why, not just what.
