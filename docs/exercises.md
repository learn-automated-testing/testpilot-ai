# Exercises

The `main` branch is the starting point for every module. Worked solutions will appear on branches named `solution/lesson-XX-<topic>`; compare with `git diff main..<branch>`.

## Module 1 – Building with the Claude API

### Lesson 1 – Your first TestPilot call

1. Copy `.env.example` to `.env` and add your API key.
2. Run `npm run triage`. Read the verdict for each of the five failures in `fixtures/runs/run-1042.json`.
3. Which verdict do you disagree with? Write down why, using only the evidence in the fixture.

### Lesson 2 – System prompts and roles

1. Open `src/prompt.ts`. Remove the rule "Prefer unknown with low confidence over a confident guess" and run the triage again. What happens to `t-006` (the avatar upload with no log or history)?
2. Put the rule back. Add one sentence to the system prompt that makes the summary easier for a manager to read, and check the result.

### Lesson 3 – Multi-turn conversation about a test run

1. Add a command `npm run ask -- <run.json>` that triages a run and then lets you ask follow-up questions ("why not flaky?") in the same conversation.
2. Keep the conversation history in an array of messages. What do you send on the third question, and why?
3. Write a test with the fake client that proves the second request contains the first answer.

### Lesson 4 – Structured output you can trust

1. Add a field `severity` (`blocker`, `major`, `minor`) to `triageResultSchema`.
2. Write the test first: a triage result without `severity` must be rejected.
3. Make the test pass, then run the real triage. Did you have to change the prompt, or was the schema enough? Explain why.

### Scenario question (exam style, written by us)

TestPilot sometimes returns `"category": "flaky"` for a failure whose history is all `passed`. The team wants this to stop. Which change is the most reliable?

- A. Add "never say flaky when the history has no failures" to the system prompt in capitals.
- B. Add a validation step in code that rejects `flaky` when `failureRate` is 0, and retries with that feedback.
- C. Lower the temperature.
- D. Add five few-shot examples of flaky tests.

Write down your answer and your reasoning before you read the solution notes for module 1.
