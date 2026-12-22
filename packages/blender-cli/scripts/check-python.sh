#!/usr/bin/env bash
# Checks blendkit and the check scripts: ruff's format and lint, then basedpyright's types and the
# tests that need no Blender, run from an ephemeral uv environment with numpy, which the scripts
# import. A missing tool fails the check
# with its name and the command that installs it. The gate runs it as `bun run python`.
set -euo pipefail

cd "$(dirname "$0")/.."

# numpy for basedpyright to resolve the scripts' imports against; uv caches the environment
numpy=numpy==2.5.5

missing=0
need() {
  command -v "$1" >/dev/null && return
  echo "check-python: $1 is missing; install it with: $2" >&2
  missing=1
}
need uv 'brew install uv (macOS), or see https://docs.astral.sh/uv/getting-started/installation/'
need ruff 'uv tool install ruff'
need basedpyright 'uv tool install basedpyright'
((missing == 0)) || exit 1

ruff format --check --no-cache --quiet .
ruff check --no-cache --quiet .
uv run --quiet --no-project --with "$numpy" basedpyright
uv run --quiet --no-project --with "$numpy" python tests/raster_test.py --quiet
