#!/usr/bin/env bash
# .claude/hooks/protect-golden.sh: PreToolUse hook for Edit, Write and Bash (lesson 46).
# The tool call arrives as JSON on stdin. Exit code 2 blocks the call and shows stderr to Claude.
#
# Golden labels may only change after a HUMAN has written the reason to .golden-change-reason.
# Claude cannot write that file: this hook blocks it, and an Edit(...) deny rule in settings.json
# backs that up (Edit rules cover every file-writing tool; Write(path) rules match nothing).
# The hook fails closed: if it cannot read the input, it blocks.

block() { echo "$1" >&2; exit 2; }

input=$(cat)
read_field() {
  if command -v jq >/dev/null 2>&1; then
    printf '%s' "$input" | jq -r "$1 // empty" 2>/dev/null
  else
    printf '%s' "$input" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{const j=JSON.parse(s);const v=$2;process.stdout.write(v==null?'':String(v))}catch{process.exit(3)}})"
  fi
}

tool=$(read_field '.tool_name' 'j.tool_name') || block "protect-golden: could not read the tool call; blocking to be safe."
[[ -z "$tool" ]] && block "protect-golden: could not read the tool call; blocking to be safe."

if [[ "$tool" == "Bash" ]]; then
  cmd=$(read_field '.tool_input.command' 'j.tool_input?.command')
  if [[ "$cmd" == *"fixtures/golden"* || "$cmd" == *".golden-change-reason"* ]]; then
    block "Golden files and the reason file cannot be changed from the shell. Use the edit tools, after a human has written the reason to .golden-change-reason."
  fi
  exit 0
fi

file=$(read_field '.tool_input.file_path' 'j.tool_input?.file_path')
if [[ "$file" == *".golden-change-reason"* ]]; then
  block "Only a human writes .golden-change-reason. Ask the user for the reason and to save it there themselves."
fi
if [[ "$file" == *"fixtures/golden/"* ]] && [[ ! -s "$CLAUDE_PROJECT_DIR/.golden-change-reason" ]]; then
  block "Golden labels are protected. Ask a human to write the reason for this change to .golden-change-reason first."
fi
exit 0
