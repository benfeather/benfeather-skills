#!/usr/bin/env bash
# Runs one test file RUNS times under load confined to one systemd scope: BUSY busy loops share
# QUOTA of CPU with the tests, so other agents on the machine aren't slowed.
# Usage (from the dev shell): 137-under-load.sh QUOTA BUSY RUNS PACKAGE TESTFILE
# e.g. 137-under-load.sh 200% 16 10 godot-cli tests/core/editors.test.ts
set -euo pipefail
if [[ ${IN_SCOPE:-} != 1 ]]; then
  # systemd-run expands $VAR in its command line, so the script re-runs itself inside the scope.
  exec systemd-run --user --scope --quiet -p CPUQuota="$1" -p MemoryMax=6G \
    --setenv=IN_SCOPE=1 --setenv=PATH -- "$0" "$@"
fi
busy=$2 runs=$3 file=$5
cd "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)/packages/$4"
pids=()
for _ in $(seq "$busy"); do
  (while :; do :; done) &
  pids+=($!)
done
trap 'kill "${pids[@]}" 2>/dev/null' EXIT
trap 'exit 143' TERM INT
pass=0 fail=0
for i in $(seq "$runs"); do
  if out=$(bun --bun vitest run "$file" 2>&1); then pass=$((pass + 1)); else
    fail=$((fail + 1))
    echo "--- run $i failed:"
    grep -E "FAIL|Error|expected|Timeout|DEBUG|^\s*[-+] " <<<"$out" | head -20
  fi
done
echo "load: $(cut -d' ' -f1 /proc/loadavg); pass=$pass fail=$fail"
