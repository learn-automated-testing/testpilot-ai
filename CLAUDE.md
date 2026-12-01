@AGENTS.md

## Claude Code specifics

- Use plan mode for changes that touch more than one file in `src/`.
- After editing, run `npm run check` and show the result.
- Golden labels in `fixtures/golden/` are protected by a hook. Before editing them, ask a human to write the reason to `.golden-change-reason`; you may not write that file yourself.
- Use the `reviewer` agent for a change you wrote, before it is committed.
