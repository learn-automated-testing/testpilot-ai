---
paths:
  - "fixtures/golden/**"
---

# Golden set rules

- A label changes only after a human has written the reason to `.golden-change-reason`. You never write that file; the hook blocks it.
- Repeat that reason in the commit message, and keep the case's `why` field in line with the label.
- New cases: add the fixture, the label and a one-line "why".
- After any change, run `npm run eval` and include the scorecard diff in the pull request.
