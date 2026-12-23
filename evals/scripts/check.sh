#!/usr/bin/env bash
# The evals' part of the gate: ruff's format and lint, basedpyright's types, the tests of the check
# scripts that have their own, then every fixture's self-test. No agent runs and no credential is
# read. The root `eval-fixtures` script runs it.
set -euo pipefail

cd "$(dirname "$0")/.."
ruff format --check --no-cache --quiet .
ruff check --no-cache --quiet .
basedpyright
for test in fixtures/*/tests/*_test.py; do python3 "$test" --quiet; done
python3 scripts/self_test.py fixtures/*/
