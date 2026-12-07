#!/usr/bin/env bash
# Shows what each harness loads at start in an eval run under each shipped condition: runs the
# synthetic fixture through `evals run` with an invalid API key, so the CLI stops at the API's
# refusal without a model call, then prints each run.json's visibleSkills count beside its
# condition's skill count, and for Claude the init event's plugins. A run the stray-skills or
# missing-skills guard refuses prints its error instead.
# Usage: probe-builtins.sh <runs-dir> [claude|codex]...
set -euo pipefail

runs=$(mkdir -p "${1:?usage: probe-builtins.sh <runs-dir> [claude|codex]...}" && cd "$1" && pwd)
shift
harnesses=("$@")
[[ $# -gt 0 ]] || harnesses=(claude codex)
evals=$(cd "$(dirname "$0")/.." && pwd)
cd "$evals/../.."

for harness in "${harnesses[@]}"; do
  for condition in none upstream ours; do
    output=$(env -u CLAUDE_CODE_OAUTH_TOKEN -u CODEX_ACCESS_TOKEN \
      ANTHROPIC_API_KEY=invalid-key-for-probe CODEX_API_KEY=invalid-key-for-probe \
      bun --silent run evals run --fixture "$evals/fixtures/tasks/synthetic-greet" \
      --condition "$condition" --harness "$harness" --tier fast --effort low --runs "$runs" 2>&1) || true
    dir=$(head -n 1 <<<"$output")
    if [[ -f $dir/run.json ]]; then
      python3 -I -c 'import json,sys
r=json.load(open(sys.argv[1])); s=set(r["skills"]); v=r["visibleSkills"]
print(sys.argv[2], sys.argv[3]+": condition skills", len(s), "| visibleSkills", None if v is None else len(v),
  "| missing", sorted(s-set(v or [])), "| stray", sorted(set(v or [])-s))' \
        "$dir/run.json" "$harness" "$condition"
      [[ $harness != claude ]] || python3 -I -c 'import json,sys
for l in open(sys.argv[1]):
  e=json.loads(l)
  if e.get("subtype")=="init": print("  init plugins", e.get("plugins")); break' "$dir/transcript.jsonl"
    else
      echo "$harness $condition: no run folder: $output"
    fi
  done
done
