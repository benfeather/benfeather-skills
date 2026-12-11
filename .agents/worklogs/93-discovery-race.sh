#!/usr/bin/env bash
# Runs wait-for-discovery.test.ts with coverage RUNS times (default 3) in a scope held to QUOTA of a
# CPU (default 5%), and says after each whether the run reached mcp.ts's listNames, which a relay
# test reaches only when its first call beats the server's tool registration.
# Usage: 93-discovery-race.sh [RUNS] [QUOTA]
set -uo pipefail
root=$(git rev-parse --show-toplevel)
cd "$root/packages/godot-cli" || exit 1
for run in $(seq "${1:-3}"); do
  systemd-run --user --scope -q -p CPUQuota="${2:-5%}" -p MemoryMax=6G -- \
    nix develop "$root" --command bun --bun vitest run --coverage --coverage.reportOnFailure \
    tests/workers/wait-for-discovery.test.ts >/tmp/93-discovery-race.log 2>&1
  echo "run $run: $(grep -E 'Tests ' /tmp/93-discovery-race.log | tr -s ' ')"
  if python3 "$root/.agents/worklogs/68-gaps.py" .tmp/coverage/coverage-final.json workers/mcp.ts |
    grep -q 'const listNames'; then
    echo '  listNames: missed'
  else
    echo '  listNames: reached'
  fi
done
