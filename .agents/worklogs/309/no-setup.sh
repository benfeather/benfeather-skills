#!/usr/bin/env bash
# Fails when, at a revision, the setup skill exists or a skill, the README or AGENTS.md
# names it: `setup`, **setup**, /setup, or "run setup".
# Usage: no-setup.sh [<rev>]   (default HEAD)
set -uo pipefail
rev=${1:-HEAD}
fail=0
if git ls-tree -r --name-only "$rev" -- skills/setup | grep -q .; then
  echo "skills/setup/ exists at $rev"
  fail=1
fi
if git grep -n -E '`/?setup`|\*\*setup\*\*|(run|load) setup' "$rev" -- skills README.md AGENTS.md; then
  fail=1
fi
[ "$fail" -eq 0 ] && echo "no-setup: ok at $rev"
exit "$fail"
