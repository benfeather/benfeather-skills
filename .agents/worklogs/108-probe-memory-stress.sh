#!/usr/bin/env bash
# Runs godot-cli's engine/memory.test.ts <copies> times at once in one CPU-capped scope, from
# packages/godot-cli in the dev shell, printing each copy's failures.
set -uo pipefail
copies=${1:-4}
quota=${2:-200%}
out=$(mktemp -d)
# shellcheck disable=SC2016 # the inner script expands its own arguments
systemd-run --user --scope -q -p "CPUQuota=$quota" -- bash -c '
  for i in $(seq "$1"); do bun --bun vitest run tests/engine/memory.test.ts >"$2/$i.log" 2>&1 & done; wait
' _ "$copies" "$out"
for log in "$out"/*.log; do
  grep -E "×|Tests  " "$log"
  grep -A12 "FAIL " "$log" | grep -E "Error|Expected|Received|❯ tests" | head -8
done
