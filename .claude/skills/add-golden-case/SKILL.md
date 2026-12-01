---
name: add-golden-case
description: Turns a real failed test into a labelled golden case for TestPilot's evaluation set. Use when someone wants to add a failure to the golden set or says TestPilot got a failure wrong.
---

1. Ask for the run file and the test id if they are not given.
2. Copy the failure into `fixtures/golden/` using the shape in `example-case.json`.
3. Ask the human for the correct category and a one-line reason. Never choose the label yourself.
4. Run `npm run eval` and show the scorecard diff.
5. Summarise what was added in two lines for the pull request description.
