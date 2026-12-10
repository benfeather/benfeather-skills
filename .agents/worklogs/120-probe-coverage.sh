#!/usr/bin/env bash
# Replay a fixture check on saved eval runs' tracker records, without a clone.
# Usage: 120-probe-coverage.sh <checks.py> <check-name> <run-dir>...
# Each run dir holds a diff.patch whose new .gh-mock/state.json is the tracker record.
set -euo pipefail
checks=$1 name=$2
shift 2
for run in "$@"; do
  work=$(mktemp -d)
  mkdir -p "$work/.gh-mock"
  awk '/^diff --git/{on = /\.gh-mock\/state\.json/; next} on && /^\+[^+]/{print substr($0, 2)} on && /^\+$/{print ""}' \
    "$run/diff.patch" >"$work/.gh-mock/state.json"
  printf '%s: ' "$(basename "$run")"
  (cd "$work" && python3 -B "$checks" "$name" && echo pass) || true
  rm -rf "$work"
done
