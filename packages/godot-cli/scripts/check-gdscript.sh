#!/usr/bin/env bash
# Checks godot-cli's GDScript helpers (gd/): gdformat's check, then gdlint against gdlintrc. A missing
# tool fails the check with its name and the command that gives it. The gate runs it as
# `bun run gdscript`.
set -euo pipefail

cd "$(dirname "$0")/.."

missing=0
for tool in gdformat gdlint; do
  command -v "$tool" >/dev/null && continue
  echo "check-gdscript: $tool is missing; it comes with gdtoolkit: nix shell nixpkgs#gdtoolkit_4 --command bun run check" >&2
  missing=1
done
((missing == 0)) || exit 1

gdformat --check gd
gdlint gd
