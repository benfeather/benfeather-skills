#!/usr/bin/env bash
# Builds the synthetic harness repo as a git bundle with a fixed commit, so the
# fixture can pin it. Fixed author, committer and dates make the commit id the
# same on every machine. Usage: make-synthetic-repo.sh <out.bundle>
set -euo pipefail

target=${1:?usage: make-synthetic-repo.sh <out.bundle>}
out="$(cd "$(dirname "$target")" && pwd)/$(basename "$target")"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

export GIT_AUTHOR_NAME=evals GIT_AUTHOR_EMAIL=evals@example.invalid
export GIT_COMMITTER_NAME=evals GIT_COMMITTER_EMAIL=evals@example.invalid
export GIT_AUTHOR_DATE='2026-01-01T00:00:00Z' GIT_COMMITTER_DATE='2026-01-01T00:00:00Z'
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1

git -C "$work" init --quiet --initial-branch=main
cat >"$work/greet.sh" <<'SH'
#!/bin/sh
# Prints a greeting.
echo "Hello, world!"
SH
cat >"$work/README.md" <<'MD'
# greet

`sh greet.sh` prints a greeting.
MD
git -C "$work" add greet.sh README.md
git -C "$work" commit --quiet -m 'Add greet.sh'
git -C "$work" bundle create --quiet "$out" main
git -C "$work" rev-parse HEAD
