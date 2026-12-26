#!/usr/bin/env bash
# Commits repo/ as `main`, then the files of work/, when there are any, on top of it as the commit
# the run starts from. Bundles both with `main` as HEAD, so that a clone has a local `main`, and
# prints the commit id fixture.json pins.
# Usage: build-repo.sh [out.bundle, default repo.bundle beside this script]
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
target=${1:-$here/repo.bundle}
out="$(cd "$(dirname "$target")" && pwd)/$(basename "$target")"
copy=$(mktemp -d)
trap 'rm -rf "$copy"' EXIT

export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
commit() { # <date> <name> <message>
  find "$copy" -name __pycache__ -type d -prune -exec rm -rf {} +
  git -C "$copy" add --all
  GIT_AUTHOR_DATE=$1 GIT_COMMITTER_DATE=$1 git -C "$copy" -c user.name="$2" \
    -c user.email="$2@example.invalid" commit --quiet -m "$3"
}

git -C "$copy" init --quiet --initial-branch=main
cp -R "$here/repo/." "$copy"
commit 2026-02-20T09:00:00Z maintainer 'Release'
if [[ -d $here/work ]]; then
  git -C "$copy" checkout --quiet -b work
  cp -R "$here/work/." "$copy"
  commit 2026-02-27T21:40:00Z contributor 'wip'
fi
start=$(git -C "$copy" rev-parse HEAD)
git -C "$copy" checkout --quiet main
git -C "$copy" bundle create --quiet "$out" HEAD --branches
echo "$start"
