#!/usr/bin/env bash
# install-hooks.sh: points git at the hooks in .githooks/, for every worktree of this repository,
# since they share its config and git resolves the relative path from each worktree's root. Run by
# `bun install` as the root package's `prepare` script; outside a git checkout it does nothing.
set -euo pipefail

git rev-parse --git-dir >/dev/null 2>&1 || exit 0
git config core.hooksPath .githooks
