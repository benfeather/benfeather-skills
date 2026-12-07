#!/usr/bin/env bash
# Merges each package's Istanbul coverage into .tmp/coverage/coverage-final.json, the one file
# fallow's health.coverage reads. Run after `bun run test`.
set -euo pipefail

cd "$(dirname "$0")/.."
shopt -s nullglob
reports=(packages/*/.tmp/coverage/coverage-final.json)
if ((${#reports[@]} == 0)); then
  echo "merge-coverage: no coverage reports; run 'bun run test' first" >&2
  exit 1
fi
mkdir -p .tmp/coverage
jq -s 'add' "${reports[@]}" >.tmp/coverage/coverage-final.json
