#!/usr/bin/env bash
# Times godot-dev's gate on a one-texture change in an lfs-fixture.py project, staged (isolated
# tree) and in place, printing each run's total and import-step seconds.
# Usage: staged-timing.sh FIXTURE RUNS [CLI...]
#   CLI: the godot-dev command and its arguments to time (default: this checkout's, through bun).
set -euo pipefail
fixture=$1
runs=$2
here=$(cd "$(dirname "$0")" && pwd)
if (($# > 2)); then cli=("${@:3}"); else cli=(bun "$here/../src/cli.ts"); fi
cd "$fixture"
step_seconds() { # the gate's JSON on stdin; prints total, then the import step's seconds
  python3 -c 'import json,sys
d=json.load(sys.stdin)
data=d.get("data") or {}
steps={s["step"]: s["seconds"] for s in data.get("steps", [])}
print("ok=%s import=%s" % (d.get("ok"), steps.get("import")))'
}
for ((run = 1; run <= runs; run++)); do
  python3 "$here/lfs-fixture.py" --replace textures/t0000.png
  git add textures/t0000.png
  start=$(date +%s.%N)
  out=$("${cli[@]}" verify --staged --fresh --json 2>/dev/null || true)
  end=$(date +%s.%N)
  printf 'staged run %d: %.2f s %s\n' "$run" "$(echo "$end - $start" | bc)" "$(step_seconds <<<"$out")"
  start=$(date +%s.%N)
  out=$("${cli[@]}" verify --fresh --json 2>/dev/null || true)
  end=$(date +%s.%N)
  printf 'in-place run %d: %.2f s %s\n' "$run" "$(echo "$end - $start" | bc)" "$(step_seconds <<<"$out")"
  git -c user.name=f -c user.email=f@localhost commit -qm "run $run" --no-verify
done
