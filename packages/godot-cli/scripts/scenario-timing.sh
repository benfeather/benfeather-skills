#!/usr/bin/env bash
# Times `scenario run` over six scenarios of a few seconds each in a long-commands-project.py
# project, for each CLI given, in turn, RUNS times.
# Usage: scenario-timing.sh PROJECT RUNS CLI_TS...
#   PROJECT: a generated project; the first call adds and commits the scenarios, and imports it.
#   CLI_TS: each godot-cli to time, by its src/cli.ts (the first call imports with the first).
set -euo pipefail
project=$1
runs=$2
clis=("${@:3}")
result=$(mktemp)
trap 'rm -f "$result"' EXIT
cd "$project"
names=(first second third fourth fifth sixth)
if [[ ! -f tests/scenarios/work.gd ]]; then
  cat >tests/scenarios/work.gd <<'GD'
extends SceneTree


func _initialize() -> void:
	root.add_child((load("res://levels/l0.tscn") as PackedScene).instantiate())
	print("Hosting, saving in ", OS.get_user_data_dir())
	for frame in 90:
		OS.delay_msec(8)
		var sum := 0
		for step in 150000:
			sum += step
		await process_frame
	print("Scenario: 1 checks, 0 failures")
	quit()
GD
  python3 -I - "${names[@]}" <<'PY'
import json, pathlib, sys
recipe = {"script": "tests/scenarios/work.gd", "args": [], "alone": True, "covers": ["levels"]}
path = pathlib.Path("tests/scenarios/recipes.json")
path.write_text(json.dumps({name: recipe for name in sys.argv[1:]}, indent=2) + "\n")
profile = pathlib.Path("godot-cli.json")
data = json.loads(profile.read_text())
data["scenarios"]["runner"] = "tests/scenarios/work.gd"
profile.write_text(json.dumps(data, indent=2) + "\n")
PY
  bun "${clis[0]}" import >/dev/null
  git add -A
  git -c user.name=f -c user.email=f@localhost commit -qm 'Six scenarios' --no-verify
fi
for ((run = 1; run <= runs; run++)); do
  for cli in "${clis[@]}"; do
    python3 -I - "$cli" "$run" "$result" "${names[@]}" <<'PY'
import json, subprocess, sys, time
cli, run, path, *names = sys.argv[1:]
start = time.monotonic()
with open(path, "w") as out:
    command = ["bun", cli, "scenario", "run", *names, "--fresh", "--json"]
    subprocess.run(command, stdout=out, stderr=subprocess.DEVNULL, check=False)
took = time.monotonic() - start
result = json.load(open(path))
plays = [play["seconds"] for play in (result.get("data") or {}).get("runs", [])]
print(f"run {run} {cli}: ok={result['ok']} {took:.1f} s, plays {plays} s")
PY
  done
done
