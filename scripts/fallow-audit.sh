#!/usr/bin/env bash
# fallow-audit.sh: `fallow audit --gate all` against `git merge-base HEAD origin/master`, the base
# CI audits against, wherever it runs: a pushed branch, a worktree, master itself. fallow's own
# default is the branch's upstream, so once a branch is pushed it audits nothing (#107). Run from
# the repository to audit; further arguments go to fallow. The root `fallow` script runs it.
#
#   scripts/fallow-audit.sh [fallow audit options]
set -euo pipefail

base_ref=origin/master
if ! git rev-parse --verify --quiet "$base_ref^{commit}" >/dev/null; then
  echo "fallow-audit: no $base_ref to audit against: run \`git fetch origin master\`" >&2
  exit 1
fi
if ! base=$(git merge-base HEAD "$base_ref"); then
  echo "fallow-audit: HEAD shares no history with $base_ref (a shallow clone?): run \`git fetch --unshallow origin\`" >&2
  exit 1
fi
exec fallow audit --gate all --base "$base" "$@"
