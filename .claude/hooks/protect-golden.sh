#!/usr/bin/env bash
# .claude/hooks/protect-golden.sh: PreToolUse hook. The tool call arrives as JSON on stdin.
# Exit code 2 blocks the call and shows stderr to Claude (lesson 46).
input=$(cat)
if command -v jq >/dev/null 2>&1; then
  file=$(printf '%s' "$input" | jq -r '.tool_input.file_path // empty')
else
  file=$(printf '%s' "$input" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{process.stdout.write(JSON.parse(s).tool_input?.file_path??"")}catch{}})')
fi
if [[ "$file" == *"fixtures/golden/"* ]] && [[ ! -f "$CLAUDE_PROJECT_DIR/.golden-change-reason" ]]; then
  echo "Golden labels are protected. Write the reason for this change to .golden-change-reason first." >&2
  exit 2
fi
exit 0
