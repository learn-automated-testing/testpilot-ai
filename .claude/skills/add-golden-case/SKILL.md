---
name: add-golden-case
description: Turns a real failed test into a labelled golden case for TestPilot's evaluation set. Use when someone wants to add a failure to the golden set or says TestPilot got a failure wrong.
---

1. Ask for the run file and the test id if they are not given. The run must be in `fixtures/runs/`.
2. Search `fixtures/golden/cases.json` for a case with the same evidence. If one exists, show it and ask whether the new case adds anything; two cases with the same evidence and different labels make the golden set contradict itself.
3. Ask the human for the correct category, any acceptable alternatives, and a one-line reason. Never choose the label yourself.
4. Ask the human to save that reason to `.golden-change-reason`. You cannot write that file; the hook blocks it.
5. Add one entry to the `cases` array in `fixtures/golden/cases.json`, in the shape of `example-case.json`, with `source` pointing at the run and test (for example `run-1099/t-040`). Do not create a separate file: the eval only reads `cases.json`.
6. Ask before running `npm run eval` (it costs tokens), then show the scorecard diff.
7. Summarise what was added in two lines for the pull request description, including the reason.
