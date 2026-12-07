#!/usr/bin/env bash
# Shows what Claude Code loads at start in an eval run under each shipped condition: runs the
# synthetic fixture through `evals run` with an invalid API key, so the CLI prints its init event
# and stops at the API's refusal without a model call, then prints each run.json's visibleSkills
# beside its condition's skill count and the init event's plugins. A run the stray-skills guard refuses prints its error instead.
# Usage: probe-builtins.sh <runs-dir>
set -euo pipefail

runs=$(mkdir -p "${1:?usage: probe-builtins.sh <runs-dir>}" && cd "$1" && pwd)
evals=$(cd "$(dirname "$0")/.." && pwd)
cd "$evals/../.."

for condition in none upstream ours; do
  output=$(env -u CLAUDE_CODE_OAUTH_TOKEN ANTHROPIC_API_KEY=invalid-key-for-probe \
    bun --silent run evals run --fixture "$evals/fixtures/tasks/synthetic-greet" \
    --condition "$condition" --harness claude --tier fast --effort low --runs "$runs" 2>&1) || true
  dir=$(head -n 1 <<<"$output")
  if [[ -f $dir/run.json ]]; then
    python3 -I -c 'import json,sys; r=json.load(open(sys.argv[1])); print(sys.argv[2]+": condition skills", len(r["skills"]), "| visibleSkills", r["visibleSkills"])' \
      "$dir/run.json" "$condition"
    python3 -I -c 'import json,sys
for l in open(sys.argv[1]):
  e=json.loads(l)
  if e.get("subtype")=="init": print("  init plugins", e.get("plugins")); break' "$dir/transcript.jsonl"
  else
    echo "$condition: no run folder: $output"
  fi
done
