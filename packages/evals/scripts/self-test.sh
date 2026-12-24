#!/usr/bin/env bash
# Harness self-test: runs the synthetic fixture under no skills and under a deliberately
# useless skill, grades the runs, and fails unless the useless skill is cut. Writes runs
# and the scorecard under .tmp/self-test/. Needs the harness's credential and the
# grader's: the harness's default one, or the one named as <harness>:<model>.
# Usage: self-test.sh <claude|codex> [replicates, default 6] [fast|standard|deep, default deep] [grader]
set -euo pipefail

harness=${1:?usage: self-test.sh <claude|codex> [replicates] [tier] [grader]}
replicates=${2:-6}
tier=${3:-deep}
grader=${4:-}
here="$(cd "$(dirname "$0")/.." && pwd)"
fixture="$here/fixtures/tasks/synthetic-greet"
out="$here/.tmp/self-test"
none="$out/conditions/none"
runs="$out/runs"

rm -rf "$runs"
mkdir -p "$none" "$runs"
for ((i = 1; i <= replicates; i++)); do
  for condition in "$none" "$here/fixtures/conditions/useless-skill"; do
    bun "$here/src/cli.ts" run --fixture "$fixture" --condition "$condition" \
      --harness "$harness" --tier "$tier" --runs "$runs" || echo "self-test: run failed; grading it anyway" >&2
  done
done
bun "$here/src/cli.ts" scorecard --fixture "$fixture" --runs "$runs" ${grader:+--grader "$grader"}
jq -e '[.cohorts[].verdicts[] | select(.condition == "useless-skill") | .keep] | length > 0 and all(. == false)' \
  "$runs/synthetic-greet/scorecard.json" >/dev/null || {
  echo "self-test: the useless skill was not cut" >&2
  exit 1
}
echo "self-test: passed, the useless skill was cut"
