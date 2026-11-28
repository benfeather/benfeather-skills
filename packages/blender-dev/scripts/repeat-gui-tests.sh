#!/usr/bin/env bash
# Probe for #398: runs tests/gui.test.ts (or FILTER's tests) RUNS times in COPIES parallel copies
# with systemd's user session hidden, as in the Nix sandbox, and counts the failing runs. Failing
# logs are kept in $TMPDIR/398-fail-*.log.
# Usage: scripts/repeat-gui-tests.sh RUNS COPIES [FILTER]
set -euo pipefail
cd "$(dirname "$0")/.."
runs=${1:-10}
copies=${2:-1}
filter=${3:-}
out=${TMPDIR:-/tmp}
args=(tests/gui.test.ts)
if [[ -n $filter ]]; then args+=(-t "$filter"); fi
one() {
  local log="$out/398-run-$1.log"
  if env -u DBUS_SESSION_BUS_ADDRESS -u XDG_RUNTIME_DIR \
    bun --bun ../../node_modules/vitest/vitest.mjs run "${args[@]}" >"$log" 2>&1; then
    rm -f "$log"
    echo pass
  else
    mv "$log" "$out/398-fail-$1.log"
    echo fail
  fi
}
results=()
for ((i = 0; i < runs; i += copies)); do
  pids=()
  for ((c = 0; c < copies && i + c < runs; c++)); do
    one $((i + c)) >"$out/398-result-$((i + c))" &
    pids+=($!)
  done
  wait "${pids[@]}"
  for ((c = 0; c < copies && i + c < runs; c++)); do
    results+=("$(cat "$out/398-result-$((i + c))")")
    rm -f "$out/398-result-$((i + c))"
  done
done
fails=0
for r in "${results[@]}"; do [[ $r == fail ]] && fails=$((fails + 1)); done
echo "runs=${#results[@]} copies=$copies fails=$fails"
