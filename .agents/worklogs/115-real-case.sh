#!/usr/bin/env bash
# #115's real case: in a copy of a project (pests-included's #95 checkout), optionally install a
# godot-cli tarball, link node_modules/godot-cli by loading the extensions, then run the project's
# ts_types and ts_lint commands and print each one's exit code and error count.
#
#   115-real-case.sh <project-copy> [tarball]
set -uo pipefail
project=$1
cd "$project" || exit 2
if (($# == 2)); then
  bun add --dev "@benfeather/godot-cli@file:$2" >/dev/null 2>&1 || { echo "install failed" >&2; exit 2; }
fi
GODOT_CLI_NO_NIX=1 bunx godot-cli --json help >/dev/null 2>&1
echo "link: $(cat node_modules/godot-cli/index.ts)"
types=$(node_modules/.bin/tsc --noEmit -p tsconfig.json --pretty false)
echo "ts_types: exit $?, $(grep -c 'error TS' <<<"$types") errors"
grep -o 'error TS[0-9]*' <<<"$types" | sort | uniq -c
lint=$(node_modules/.bin/oxlint --tsconfig tsconfig.json --deny-warnings asset_tools/repo 2>&1)
echo "ts_lint: exit $?; $(grep -E '^Found|warnings? and' <<<"$lint")"
grep -o 'typescript-eslint([a-z-]*)\|typescript(no-unsafe[a-z-]*)' <<<"$lint" | sort | uniq -c
exit 0
