#!/usr/bin/env bash
# Builds this fixture's repo.bundle from this repo at the commit before scene bench was built, and
# prints the commit id fixture.json pins. It keeps the files alone, in one new commit, so the
# finished work isn't in its history, and leaves out the agent instructions, wherever they lie.
# Usage: build-repo.sh [out.bundle, default repo.bundle beside this script]
set -euo pipefail

before_work=8b6f10a3e67f8e65652716fabef7928ef10f739a
here="$(cd "$(dirname "$0")" && pwd)"
files=$(mktemp -d)
trap 'rm -rf "$files"' EXIT

# git archive takes only the folder it runs in.
git -C "$here/../../.." archive "$before_work" | tar -x -C "$files"
(
  cd "$files"
  # The root README and changelog list the skills.
  rm -rf skills docs/agents .agents .claude-plugin .codex-plugin plugin.json README.md CHANGELOG.md
  find . \( -name SKILL.md -o -name AGENTS.md -o -name CLAUDE.md \) -type f -delete
)
"$here/../../scripts/bundle-synthetic.sh" "$files" "${1:-$here/repo.bundle}"
