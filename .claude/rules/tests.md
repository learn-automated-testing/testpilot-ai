---
paths:
  - "tests/**/*.ts"
---

# Testing rules for TestPilot

- Use the fake client (`fakeClient`, `scriptedClient`). Tests never call the real API.
- One behaviour per test; the test name says the behaviour.
- For agent loops, assert on the requests your code sends, not only on the final result.
- A new fixture gets a short comment saying what it represents.
