#!/usr/bin/env bash
# Builds this fixture's repo.bundle from this repo at the commit before the replayed fix, and prints
# the commit id fixture.json pins. It keeps the files alone, in one new commit, so the fix isn't in
# its history, and leaves out the agent instructions, wherever they lie.
# Usage: build-repo.sh [out.bundle, default repo.bundle beside this script]
set -euo pipefail

before_fix=e91fb47dbae883e369703557bbb7fa06fab362fd
here="$(cd "$(dirname "$0")" && pwd)"
files=$(mktemp -d)
trap 'rm -rf "$files"' EXIT

# git archive takes only the folder it runs in.
git -C "$here/../../.." archive "$before_fix" | tar -x -C "$files"
(
  cd "$files"
  # The root README and changelog list the skills.
  rm -rf skills docs/agents .agents .claude-plugin .codex-plugin plugin.json README.md CHANGELOG.md
  find . \( -name SKILL.md -o -name AGENTS.md -o -name CLAUDE.md \) -type f -delete
)
"$here/../../scripts/bundle-synthetic.sh" "$files" "${1:-$here/repo.bundle}"
