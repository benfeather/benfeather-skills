#!/usr/bin/env bash
# Runs godot-cli's tests (all, or the files given) with coverage in the dev shell, engine tests on,
# and lists each uncovered statement, function and branch arm, optionally only in files matching
# ONLY. Usage: 93-gaps.sh [-o ONLY] [TEST-FILE...]
set -uo pipefail
only=''
if [[ ${1:-} == -o ]]; then
  only=$2
  shift 2
fi
root=$(git rev-parse --show-toplevel)
cd "$root/packages/godot-cli" || exit 1
GODOT_CLI_ENGINE_TESTS=required nix develop "$root" --command bun --bun vitest run --coverage "$@" >/tmp/93-gaps.log 2>&1
grep -E 'Test Files|Tests |FAIL|All files' /tmp/93-gaps.log | head -20
python3 "$root/.agents/worklogs/68-gaps.py" .tmp/coverage/coverage-final.json "$only"
