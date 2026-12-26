#!/usr/bin/env bash
# Fails when, at a revision, the triage skill exists or a skill, the README, AGENTS.md, the
# tracker doc, a plugin manifest or the lint ratchet names it. The labels are left out: `needs-triage`,
# "triage labels" and `triage-labels.md`.
# Usage: no-triage.sh [<rev>]   (default HEAD)
set -uo pipefail
rev=${1:-HEAD}
fail=0
if git ls-tree -r --name-only "$rev" -- skills/triage | grep -q .; then
  echo "skills/triage/ exists at $rev"
  fail=1
fi
if git grep -n -i -P '(?<!needs-)\btriage\b(?![- ]labels)' "$rev" -- skills README.md AGENTS.md docs/agents/issue-tracker.md \
  plugin.json .claude-plugin .codex-plugin .agents/plugins packages/skill-lint/ratchet.json; then
  fail=1
fi
[ "$fail" -eq 0 ] && echo "no-triage: ok at $rev"
exit "$fail"
