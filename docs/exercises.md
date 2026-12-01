# Exercises

The `main` branch is the starting point for every module. Worked solutions will appear on branches named `solution/lesson-XX-<topic>`; compare with `git diff main..<branch>`.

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
