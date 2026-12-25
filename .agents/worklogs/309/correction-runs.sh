#!/usr/bin/env bash
# Makes runs of the `correction` fixture under a pushed commit's skills, two at once,
# and stops at the first batch with a failed run (never retries: a usage limit must be reported).
# Usage: correction-runs.sh <commit> <runs dir> <batches>
set -uo pipefail
commit=$1 runs=$2 batches=$3
set -a; . /home/ben/Developer/skills/.env; set +a
instruct=$(jq -r '.fixtures.correction.instruct' evals/cohorts.json)
one() {
  bun run evals run --fixture evals/fixtures/correction --runs "$runs" --condition ours \
    --as absorb-setup --commit "$commit" --harness claude --tier deep --effort medium \
    --instruct "$instruct"
}
for batch in $(seq 1 "$batches"); do
  one > "$runs/batch-$batch-a.log" 2>&1 & a=$!
  one > "$runs/batch-$batch-b.log" 2>&1 & b=$!
  wait "$a"; ea=$?
  wait "$b"; eb=$?
  echo "batch $batch: exits $ea $eb"
  if [ "$ea" -ne 0 ] || [ "$eb" -ne 0 ]; then
    echo "stopping: a run failed"
    exit 1
  fi
done
