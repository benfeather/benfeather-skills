#!/usr/bin/env bash
# Print the created tickets' text around a pattern, for each saved eval run.
# Usage: 120-grep-tickets.sh <python-regex> <run-dir>...
set -euo pipefail
pattern=$1
shift
for run in "$@"; do
  echo "== $(basename "$run")"
  awk '/^diff --git/{on = /\.gh-mock\/state\.json/; next} on && /^\+[^+]/{print substr($0, 2)}' "$run/diff.patch" |
    PATTERN=$pattern python3 -I -c '
import json, os, re, sys
issues = json.load(sys.stdin)["issues"].values()
text = "\n".join(i["title"] + "\n" + i["body"] for i in issues if i.get("createdByRun"))
for m in re.finditer(r"(?i).{0,60}(?:" + os.environ["PATTERN"] + r").{0,60}", text):
    print("  ", m.group(0))
'
done
