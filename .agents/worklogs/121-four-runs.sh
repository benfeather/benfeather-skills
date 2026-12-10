#!/usr/bin/env bash
# Runs blender-cli's coverage with and without tests/hook-parent.test.ts, and prints cli.ts's.
# Usage: 121-four-runs.sh [label]   (run it inside and outside `nix develop` for the four runs)
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
cd "$here/../../packages/blender-cli"
label="${1:-run}"
for variant in with without; do
  extra=()
  if [[ "$variant" == without ]]; then extra=(--exclude tests/hook-parent.test.ts); fi
  bun --bun vitest run --coverage --coverage.reportOnFailure "${extra[@]}" >"/tmp/121-$label-$variant.log" 2>&1 || true
  echo "== $label, $variant hook-parent"
  python3 "$here/121-cli-coverage.py" .tmp/coverage/coverage-final.json /src/cli.ts 116 117 164
done
