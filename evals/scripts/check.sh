#!/usr/bin/env bash
# The evals' part of the gate: ruff's format and lint, basedpyright's types and the scripts' own
# tests; then, for each fixture the branch can have broken (changed_fixtures.py), the tests of its
# check scripts and its self-test. No agent runs and no credential is read. The root
# `eval-fixtures` script runs it; EVALS_SELF_TESTS=all tests every fixture, as CI does.
set -euo pipefail
shopt -s nullglob

cd "$(dirname "$0")/.."
ruff format --check --no-cache --quiet .
ruff check --no-cache --quiet .
basedpyright
for test in scripts/*_test.py; do
  [[ $test == scripts/self_test.py ]] || python3 "$test" --quiet
done

chosen=$(python3 scripts/changed_fixtures.py)
[[ -n $chosen ]] || exit 0
mapfile -t fixtures <<<"$chosen"
for fixture in "${fixtures[@]}"; do
  for test in "$fixture"/tests/*_test.py; do python3 "$test" --quiet; done
done
python3 scripts/self_test.py "${fixtures[@]}"
