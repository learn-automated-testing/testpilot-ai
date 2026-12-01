---
paths:
  - "fixtures/golden/**"
---

# Golden set rules

- Never change an existing label without a reason in the commit message.
- New cases: add the fixture, the label and a one-line "why".
- After any change, run `npm run eval` and include the scorecard diff in the pull request.
