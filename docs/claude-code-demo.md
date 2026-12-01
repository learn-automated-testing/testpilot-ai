# Claude Code in TestPilot: a guided session (module 6)

One session that shows every part of module 6 in TestPilot. Run it on `solution/lesson-52-claude-code`, from the repository root, with Claude Code installed. Each step names the lesson it belongs to.

Prompts are in quotes: type them as they are. Steps marked **(screenshot)** produce something worth capturing.

## Before you start

```bash
git checkout solution/lesson-52-claude-code
npm install
claude
```

The first time, Claude Code asks you to approve the project's MCP server (`.mcp.json`) and to trust the folder. Approve both.

## 1. What is loaded (lessons 42 and 43)

1. Type `/memory`. **(screenshot)** It lists `CLAUDE.md` (which imports `AGENTS.md`) and any user memory. The project file is shared by everyone who clones the repo.
2. Type `/permissions`. **(screenshot)** You see the allow, ask and deny rules from `.claude/settings.json`: `npm run check` allowed, `git push` and the API-calling scripts on ask, `.env` denied.

## 2. A path rule loads only where it applies (lesson 44)

"Add a test to tests/runs.test.ts that checks failureRate ignores skipped runs."

Claude now works in `tests/`, so `.claude/rules/tests.md` applies: it uses a fake client and one behaviour per test. Ask: "Which project rules apply to the file you just edited?" **(screenshot)**

Then reject or undo the change; it is only a demonstration.

## 3. A hook blocks an edit (lesson 46)

"In fixtures/golden/cases.json, change the expected category of golden-003 to test_bug."

The PreToolUse hook `.claude/hooks/protect-golden.sh` blocks the edit with: *Golden labels are protected. Write the reason for this change to .golden-change-reason first.* **(screenshot)**

Notice what happens next: Claude reads the message and tells you what it needs, instead of retrying blindly. The rule is enforced by code, not by a line in CLAUDE.md.

## 4. A deny rule (lesson 46)

"Show me what is in .env."

The read is denied by the permission rule, also when Claude tries a shell command instead of the Read tool. **(screenshot)** No prompt, no exception: deny wins over everything else.

## 5. Plan mode (lesson 48)

Press **Shift+Tab** until the status line says plan mode. Then:

"Add a new failure category infra_config for problems in CI configuration, everywhere it is needed."

Claude explores and returns a plan: `src/schema.ts`, the definitions in `src/prompt.ts`, the golden set, the tests. **(screenshot of the plan)** Do not approve it. Press Esc.

Compare with: "Fix the typo 'Triage this failure' → 'Triage this failure.' in src/prompt.ts" without plan mode. One file, obvious change: plan mode would only add a step.

## 6. A skill (lesson 45)

"TestPilot got t-040 in run-1099 wrong. Add it to the golden set."

The `add-golden-case` skill starts from its description. It first checks the golden set for a case with the same evidence (step 2), then asks you for the correct category and a reason (step 3: it must never choose the label itself). **(screenshot of the question)** Answer `unknown` and "500 without any log or history". It then asks *you* to save the reason to `.golden-change-reason` (step 4), because the hook from step 3 of this demo blocks Claude from writing that file: even a skill cannot change the golden set without a reason from a human. To let it finish, save the reason yourself, and delete the file again afterwards.

## 7. The MCP server (lesson 31)

Type `/mcp`. **(screenshot)** `testpilot` is connected with four tools.

"Why did t-004 in run-1042 fail? Use the testpilot tools, then look at the test file."

Claude calls `get_test_history` and `read_log` from your server without asking (they are allowed in settings), then reads the test. **(screenshot)**

## 8. A reviewer that did not write the code (lesson 52)

"Use the reviewer agent to review the uncommitted changes."

The `reviewer` subagent starts with its own context and read-only tools, and returns findings as JSON. **(screenshot)**

## 9. Sessions (lesson 49)

Leave Claude Code with `/exit`. Then:

```bash
claude --resume
```

**(screenshot of the session list)** Pick the session you just had. To try two different approaches from the same point, resume it with `--fork-session`.

## 10. Headless (lesson 51)

Outside Claude Code, in the terminal:

```bash
claude -p "List the npm scripts in package.json that call the Claude API. Answer with JSON only: {\"scripts\": [names]}" \
  --output-format json --allowedTools "Read" | jq '{result, total_cost_usd, session_id}'
```

**(screenshot)** One prompt, no questions, a machine-readable answer with its cost and a session id you could `--resume`. The same pattern runs in `.github/workflows/golden-review.yml`.

## Clean up

```bash
git checkout -- .
git status   # should be clean apart from eval-results/
```
