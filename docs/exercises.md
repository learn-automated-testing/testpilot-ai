# Exercises

The `main` branch is the starting point for every module. Worked solutions are on branches named `solution/lesson-XX-<topic>`; compare with `git diff main..<branch>`.

Lesson numbers match the course on learnautomatedtesting.com. Module 1 (lessons 1–7) is orientation and setup; the exercises start in module 2.

## Module 2 – Building with the Claude API

### Lesson 8 – Read the request, then send it

1. Read `src/triage.ts` and list every field the request sends.
2. Before you run anything, write down your own verdict for each of the five failures in `fixtures/runs/run-1042.json`.
3. Copy `.env.example` to `.env`, add your API key and run `npm run triage`.
4. Which verdict do you disagree with? Write down why, using only the evidence in the fixture.

### Lesson 9 – Structured output you can trust

1. Add a field `severity` (`blocker`, `major`, `minor`) to `triageResultSchema`.
2. Write the test first: a triage result without `severity` must be rejected.
3. Make the test pass, then run the real triage. Did you have to change the prompt, or was the schema enough? Explain why.

### Lesson 10 – A rule the model must not break

1. Open `src/prompt.ts`. Remove the rule "Prefer unknown with low confidence over a confident guess" and run the triage again. What happens to `t-006` (the avatar upload with no log or history)? Put the rule back.
2. Scenario (exam style, written by us): TestPilot sometimes returns `"category": "flaky"` for a failure whose history is all `passed`. The team wants this to stop. Which change is the most reliable?
   - A. Add "never say flaky when the history has no failures" to the system prompt in capitals.
   - B. Add a validation step in code that rejects `flaky` when `failureRate` is 0, and retries with that feedback.
   - C. Lower the temperature.
   - D. Add five few-shot examples of flaky tests.
3. Write down your answer and reasoning, then build it: the guard, plus a test where the fake client answers `flaky` first and a valid verdict second.

### Lesson 11 – Follow-up questions

1. Add a command `npm run ask -- <run.json>` that triages a run and then lets you ask follow-up questions ("why not flaky?") in the same conversation.
2. Keep the conversation history in an array of messages. What do you send on the fifth question, and why?
3. Write a test with the fake client that proves the second request contains the first answer.

## Module 3 – Prompts under pressure

The golden set and `npm run eval` are on `solution/lesson-18-eval`. Build your own first (lessons 17 and 18), then compare. **For lessons 19–22, start from that branch:** every exercise there is measured with `npm run eval`.

```bash
git checkout solution/lesson-18-eval
npm run eval                 # one run of all 20 golden cases
npm run eval -- --repeat 3   # majority verdict, shows unstable cases
```

The golden set is `fixtures/golden/cases.json`: 20 cases, four per category, each pointing to a failure in `fixtures/runs/run-1042.json` or `run-1077.json` and carrying the reason for its label.

## Modules 5 and 7 – A red pipeline

`fixtures/runs/run-1099.json` has 40 failures for the team and reliability lessons (36, 40, 56, 60): 12 payment-sandbox errors, 15 search timeouts, 10 pricing assertions after the PricingService refactor and 3 unrelated failures.

## Module 4 – Tools and MCP

Worked solution: `solution/lesson-31-mcp-server`, covering lessons 24–31.

```bash
git checkout solution/lesson-31-mcp-server
npm run triage:tools -- --only t-004          # the agent loop, tools in-process
npm run triage:tools -- --only t-004 --mcp    # the same loop, tools via testpilot-mcp
```

- `docs/toolbox.md`: the toolbox table from lesson 24
- `src/tools/toolbox.ts`: the five tools, the four error kinds, `create_issue` as a proposal with an idempotency key
- `src/agent.ts`: the loop with `submit_verdict`, step limit and `stop_reason` handling
- `tests/agent.test.ts`: the happy path and the unhappy paths from lesson 29, with a scripted model
- `mcp/server.ts` and `.mcp.json`: the read-only tools as an MCP server, for TestPilot and Claude Code

Try `t-004` with and without tools. The full log contains a line the captured lines did not: what does it change about the verdict?

## Module 5 – A triage team

Worked solution: `solution/lesson-40-triage-team`, covering lessons 34–40. It builds on `solution/lesson-31-mcp-server`.

```bash
git checkout solution/lesson-40-triage-team
npm install
npm run team                 # run-1099: 40 failures, specialists on the Messages API
npm run team -- --sdk        # the same team, specialists on the Agent SDK with testpilot-mcp
```

- `src/team/grouping.ts`: 40 failures become a handful of groups, in code (lesson 36)
- `src/team/specialists.ts`: the three specialists, their tools and their briefs (lessons 35 and 37)
- `src/team/schemas.ts`: one result schema per specialist, with sourced evidence (lesson 38)
- `src/team/coordinator.ts`: plan check, validation with one retry, conflicts, the bug-writer gate, not-triaged and the coverage check (lessons 36–40)
- `src/team/runners.ts`: the same specialists on the Messages API or the Agent SDK (lesson 34)
- `tests/team.test.ts`: every path with scripted specialists, no API key needed

The coordinator here is code, not a model: every decision it makes can be checked in code, so it is. Lesson 35's exercise asks you to try a model as coordinator with the SDK's `agents` option; compare what you gain and what you can no longer test.

## Module 7 – Production reliability

Worked solution: `solution/lesson-60-reliability`, covering lessons 54–60. It builds on all earlier modules.

```bash
git checkout solution/lesson-60-reliability
npm install
npm run team                      # writes a trace to traces/
npm run trace -- --test t-031     # lesson 60: which tools ran for t-031, how long, what the verdict relied on
npm run eval -- --only golden-021,golden-022,golden-023   # lesson 59: the injection cases
```

| Lesson | Where |
|---|---|
| 54 Gates | `create_issue` preconditions in `src/tools/toolbox.ts`; the bug-proposal gate in `src/team/coordinator.ts` |
| 55 Escalation | `src/team/escalation.ts`: `shouldEscalate` with structured output |
| 56 Case file | `src/team/casefile.ts`, sent in `<case_file>` tags by `runToolLoop` in `src/agent.ts` |
| 57 Big logs | `read_log` with numbered lines, `from`/`to` and `omitted` |
| 58 Sources | `src/team/evidence.ts`: every quote checked against what the agent was shown, one retry, then flagged |
| 59 Injection | `golden-021` to `golden-023` in the golden set; the gate test in `tests/agent.test.ts` |
| 60 Tracing | `src/trace.ts` (one trace id, masking), `src/trace-cli.ts` |

The tests in `tests/reliability.test.ts` cover every path without an API key.

