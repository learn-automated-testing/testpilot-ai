---
name: add-golden-case
description: Turns a real failed test into a labelled golden case for TestPilot's evaluation set. Use when someone wants to add a failure to the golden set or says TestPilot got a failure wrong.
---

1. Ask for the run file and the test id if they are not given.
2. Search `fixtures/golden/cases.json` for a case with the same evidence. If one exists, show it and ask whether the new case adds anything; two cases with the same evidence and different labels make the golden set contradict itself.
3. Copy the failure into `fixtures/golden/` using the shape in `example-case.json`.
4. Ask the human for the correct category and a one-line reason. Never choose the label yourself.
5. Run `npm run eval` and show the scorecard diff.
6. Summarise what was added in two lines for the pull request description.
