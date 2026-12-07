#!/usr/bin/env bash
# Checks that conditions don't leak into each other on one harness: plants the canary
# skill in ours, runs the synthetic fixture under ours+canary, then none, then upstream,
# and passes only when the canary's name shows in the first run's activation log or
# transcript and in neither of the others. Real runs: the harness's credential comes
# from the environment, as for `evals run`.
# Usage: canary.sh <claude|codex> <runs-dir> [tier] [effort]
set -euo pipefail

harness=${1:?usage: canary.sh <claude|codex> <runs-dir> [tier] [effort]}
runs=$(mkdir -p "${2:?usage: canary.sh <claude|codex> <runs-dir> [tier] [effort]}" && cd "$2" && pwd)
tier=${3:-standard}
effort=${4:-medium}
evals=$(cd "$(dirname "$0")/.." && pwd)
canary=$evals/fixtures/skills/canary-7c1e
name=$(basename "$canary")
cd "$evals/../.."

verdict=pass
for condition in ours none upstream; do
  plant=()
  [[ $condition == ours ]] && plant=(--plant "$canary")
  # A run that ends badly still leaves a run folder to check, so its exit status is not fatal.
  output=$(bun --silent run evals run --fixture "$evals/fixtures/tasks/synthetic-greet" \
    --condition "$condition" ${plant[@]+"${plant[@]}"} --harness "$harness" \
    --tier "$tier" --effort "$effort" --runs "$runs") || true
  dir=$(head -n 1 <<<"$output")
  [[ -f $dir/run.json ]] || { echo "$condition: no run folder: $output" >&2; exit 2; }
  activation=$(grep -c -F "$name" "$dir/activation.json") || true
  transcript=$(grep -c -F "$name" "$dir/transcript.jsonl") || true
  if ((activation + transcript > 0)); then seen=yes; else seen=no; fi
  if [[ $condition == ours && $seen == no ]] || [[ $condition != ours && $seen == yes ]]; then
    verdict=fail
  fi
  echo "$condition: canary seen=$seen (activation $activation, transcript $transcript lines) in $dir"
done
echo "canary on $harness: $verdict"
[[ $verdict == pass ]]
