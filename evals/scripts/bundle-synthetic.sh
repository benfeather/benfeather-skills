#!/usr/bin/env bash
# Commits a folder of files as a one-commit repo, bundles it, and prints the commit id. The author
# and dates are fixed, so the same files give the same id on every machine.
# Usage: bundle-synthetic.sh <folder> <out.bundle>
set -euo pipefail

usage='usage: bundle-synthetic.sh <folder> <out.bundle>'
source=${1:?$usage}
target=${2:?$usage}
out="$(cd "$(dirname "$target")" && pwd)/$(basename "$target")"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

export GIT_AUTHOR_NAME=evals GIT_AUTHOR_EMAIL=evals@example.invalid
export GIT_COMMITTER_NAME=evals GIT_COMMITTER_EMAIL=evals@example.invalid
export GIT_AUTHOR_DATE='2026-01-01T00:00:00Z' GIT_COMMITTER_DATE='2026-01-01T00:00:00Z'
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1

cp -R "$source/." "$work"
find "$work" -name __pycache__ -type d -prune -exec rm -rf {} +
git -C "$work" init --quiet --initial-branch=main
git -C "$work" add --all
git -C "$work" commit --quiet -m 'Import'
git -C "$work" bundle create --quiet "$out" main
git -C "$work" rev-parse HEAD
