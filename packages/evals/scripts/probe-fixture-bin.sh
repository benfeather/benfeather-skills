#!/usr/bin/env bash
# Checks live that a fixture's bin/ reaches the agent's shell: runs tests/tasks/stub-gh, whose
# prompt has the agent run `command -v gh` and `gh`, and passes only when the transcript shows
# gh resolving into the sandbox's copy of bin/ and printing the stub's marker. Real runs: the
# harness's credential comes from the environment, as for `evals run`.
# Usage: probe-fixture-bin.sh <claude|codex> <runs-dir> [tier] [effort]
set -euo pipefail

usage='usage: probe-fixture-bin.sh <claude|codex> <runs-dir> [tier] [effort]'
harness=${1:?$usage}
runs=$(mkdir -p "${2:?$usage}" && cd "$2" && pwd)
tier=${3:-fast}
effort=${4:-low}
evals=$(cd "$(dirname "$0")/.." && pwd)
cd "$evals/../.."

# A run that ends badly still leaves a run folder to check, so its exit status is not fatal.
output=$(bun --silent run evals run --fixture "$evals/tests/tasks/stub-gh" --condition none \
  --harness "$harness" --tier "$tier" --effort "$effort" --runs "$runs") || true
dir=$(head -n 1 <<<"$output")
[[ -f $dir/run.json ]] || { echo "no run folder: $output" >&2; exit 2; }
resolved=$(grep -c -E '/\.evals/bin/gh' "$dir/transcript.jsonl") || true
marker=$(grep -c -F 'evals-stub-gh' "$dir/transcript.jsonl") || true
echo "gh resolved into the sandbox bin/ on $resolved lines, stub marker on $marker lines, in $dir"
((resolved > 0 && marker > 0))
