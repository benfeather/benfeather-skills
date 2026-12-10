#!/usr/bin/env bash
# #110's proofs, run against the land.sh given (default: this checkout's; pass master's to see the
# fault). 1: land_test.sh's cases with that land.sh. 2: #103's real landing, in a throwaway clone:
# the worktree of 103-load-tests at 5ca7f39^1 with its dependencies installed, master at 5ca7f39^2
# (which had gained packages/godot-cli), a local bare remote and a stub gh; land.sh merges master in
# and checks with `bun run lint && bun run typecheck`.
#
#   bash .agents/worklogs/110-past-case.sh [land.sh]
#   bash .agents/worklogs/110-past-case.sh <(git show master:skills/orchestrator/scripts/land.sh)
set -euo pipefail

here=$(git rev-parse --show-toplevel)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/scripts" "$tmp/bin"
cat "${1:-$here/skills/orchestrator/scripts/land.sh}" >"$tmp/scripts/land.sh"
land=$tmp/scripts/land.sh
cp "$here/skills/orchestrator/scripts/land_test.sh" "$tmp/scripts/"

echo "== 1. land_test.sh"
bash "$tmp/scripts/land_test.sh" 2>&1 | grep -E '^(FAIL|land_test)' || true

echo "== 2. #103's landing"
git clone -q --no-checkout "$here" "$tmp/main"
git -C "$tmp/main" checkout -q -B master 5ca7f39^2
git -C "$tmp/main" worktree add -q -b 103-load-tests "$tmp/wt" 5ca7f39^1
(cd "$tmp/wt" && bun install --frozen-lockfile >/dev/null 2>&1)
git init -q --bare "$tmp/remote/r.git"
git -C "$tmp/main" remote set-url origin "$tmp/remote/r.git"
git -C "$tmp/main" push -q -u origin master
# shellcheck disable=SC2016 # the stub expands them, not this script
printf '#!/bin/sh\ncase "$1 $2" in\n"repo view") echo trunk ;;\n"pr list") echo "7 OPEN https://github.com/o/r/pull/7" ;;\n"pr view") echo OPEN ;;\nesac\n' >"$tmp/bin/gh"
chmod +x "$tmp/bin/gh"
(cd "$tmp/main" && PATH="$tmp/bin:$PATH" bash "$land" 103-load-tests --into master --no-ci \
  --check 'bun run lint && bun run typecheck' 2>&1) |
  grep -E "^land: |^landed |Cannot find type definition file" | sort -u || true
