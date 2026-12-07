#!/usr/bin/env bash
# Runs oxlint on the given paths with the engine-runtime/blender-dev override removed, as JSON.
# Usage: 68-lint-without-override.sh OUT.json PATH...
set -euo pipefail
out=$1
shift
cd "$(git rev-parse --show-toplevel)"
cp .oxlintrc.json .tmp-oxlintrc.json
trap 'mv .tmp-oxlintrc.json .oxlintrc.json' EXIT
jq '.overrides |= map(select(any(.files[]; startswith("packages/engine-runtime/")) | not))' .tmp-oxlintrc.json >.oxlintrc.json
bunx oxlint -f json "$@" >"$out" || true
