#!/usr/bin/env bash
# Reproduces PR #101's CI fallow verdict on a Linux machine: runs godot-cli's suite with
# ImageMagick 7's `magick` hidden from PATH (Ubuntu's runner ships only IM6's `convert`), keeps its
# coverage even when machine-bound tests fail, merges it and audits against CI's base.
# Usage: 88-ci-fallow.sh [--with-magick]
set -euo pipefail

root="$(git rev-parse --show-toplevel)"
cd "$root"

if [[ "${1:-}" != --with-magick ]]; then
  shadow="$(mktemp -d)"
  trap 'rm -rf "$shadow"' EXIT
  path=""
  IFS=: read -ra dirs <<<"$PATH"
  for dir in "${dirs[@]}"; do
    if [[ -x "$dir/magick" ]]; then
      copy="$shadow/$(printf '%s' "$dir" | tr / _)"
      mkdir -p "$copy"
      for entry in "$dir"/*; do
        [[ "$(basename "$entry")" == magick ]] || ln -s "$entry" "$copy/"
      done
      dir="$copy"
    fi
    path="${path:+$path:}$dir"
  done
  export PATH="$path"
fi
command -v magick >/dev/null && echo "magick: on PATH" || echo "magick: hidden"

(cd packages/godot-cli && bun --bun vitest run --coverage --coverage.reportOnFailure 2>&1 |
  grep -E 'Test Files|Tests  |FAIL ' | cut -c1-160) || true
scripts/merge-coverage.sh
base="$(git merge-base HEAD origin/master)"
node_modules/.bin/fallow audit --gate all --base "$base" 2>&1 |
  sed -n '/High complexity functions/,/To suppress/p' | grep -vE '^\s+(Functions exceeding|dimension|https)' || true
node_modules/.bin/fallow audit --gate all --base "$base" >/dev/null 2>&1 && echo "fallow: pass" || echo "fallow: FAIL"
