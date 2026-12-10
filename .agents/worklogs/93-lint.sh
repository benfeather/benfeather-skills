#!/usr/bin/env bash
# Runs oxlint on the given paths with godot-cli's override removed, and lists each finding as
# RULE FILE:LINE:COL MESSAGE. MODE (src, tests, jsdoc or all) picks which. Usage: 93-lint.sh MODE PATH...
set -euo pipefail
mode=$1
shift
cd "$(git rev-parse --show-toplevel)"
out=$(mktemp)
if jq -e '.overrides | any(.files | any(startswith("packages/godot-cli/")))' .oxlintrc.json >/dev/null; then
  cp .oxlintrc.json "$out.rc"
  trap 'mv "$out.rc" .oxlintrc.json; rm -f "$out"' EXIT
  jq '.overrides |= map(select(any(.files[]; startswith("packages/godot-cli/")) | not))' "$out.rc" >.oxlintrc.json
fi
bunx oxlint -f json "$@" >"$out" || true
python3 .agents/worklogs/68-findings.py "$out" "$mode" | sed 's#packages/godot-cli/##'
