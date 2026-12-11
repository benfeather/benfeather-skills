#!/usr/bin/env bash
# 144-own-landing.sh: this repo's landing check on a dependency tree installed as land.sh now
# installs it, without lifecycle scripts.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
find . -name node_modules -type d -prune -exec rm -rf {} +
bun install --frozen-lockfile --ignore-scripts
nix develop --command bun run check
