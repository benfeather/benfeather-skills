#!/usr/bin/env bash
# Temporary (#218): walks a small scene over and over for SECONDS_LEFT seconds in WORKERS loops, and
# counts the drawn Godots whose log holds the allocator lines. Fails when one does.
# Usage: run.sh short|sway probe|plain [workers] [seconds] [render]
# LOSE=mid|end kills the walk's Xvfb once it has drawn ten frames, or once it wrote its result (one
# worker). LOSE=steal runs Xvfbs in private networks beside the walks, which take their displays
# (#214), each killed after a few seconds. CODE runs another checkout's godot-cli.
set -uo pipefail
kind=$1 probe=$2 workers=${3:-5} limit=${4:-600} render=${5:-software}
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
work=$(mktemp -d)
godot=$(command -v godot)
code=${CODE:-$repo}
lose=${LOSE:-}
mkdir -p "$work/probes" "$work/hits"

preload=
if [[ $probe == probe ]]; then
  nix shell --inputs-from "$repo" nixpkgs#gcc --command \
    gcc -shared -fPIC -O1 -U_FORTIFY_SOURCE -D_FORTIFY_SOURCE=0 -o "$work/probe.so" "$here/probe.c" -ldl || exit 2
  preload="LD_PRELOAD=$work/probe.so"
fi
cat >"$work/godot" <<SH
#!/usr/bin/env bash
echo "args: \$*" >"$work/probes/\$PPID-\$\$-\$RANDOM"
file=\$(ls -t "$work"/probes/*-\$\$-* | head -1)
exec env PROBE_FILE="\$file" $preload "$godot" "\$@"
SH
chmod +x "$work/godot"
export GODOT=$work/godot GODOT_CLI_MEMORY_FLOOR_GB=0

if [[ $kind == sway ]]; then
  passes='{"name":"passes","speed":3,"keys":[{"at":[0,1.7,0],"yaw":0,"pitch":8,"spin":4}]},'
fi
lose_display() {
  local found='*/00009.jpg'
  [[ $lose == mid ]] || found='walk.result.json'
  while [[ -z $(find "$1/.tmp" -path "*$found" -print -quit 2>/dev/null) ]]; do sleep 0.002; done
  pkill -KILL Xvfb
}
thieves() {
  local n
  for n in 1 2 3; do
    while true; do
      timeout -s KILL $((n + 1)) unshare -rn Xvfb -displayfd 1 -screen 0 1920x1080x24 -nolisten tcp >/dev/null 2>&1
    done &
  done
  wait
}

loop() {
  local root=$work/project-$1 end=$((SECONDS + limit)) turn=0 out
  mkdir -p "$root/.godot" "$root/runs"
  export ENGINE_RUNTIME_STATE_DIR=$work/state-$1 XDG_CACHE_HOME=$work/cache-$1 XDG_CONFIG_HOME=$work/config-$1
  mkdir -p "$ENGINE_RUNTIME_STATE_DIR" "$XDG_CACHE_HOME" "$XDG_CONFIG_HOME"
  touch "$root/runs/.gdignore"
  echo '.tmp/' >"$root/.gitignore"
  echo 'config_version=5' >"$root/project.godot"
  echo '{"version":1,"devShell":"none"}' >"$root/godot-cli.json"
  cp "$repo/packages/godot-cli/tests/scene/fixtures/walk_moving.gd" "$root/moving.gd"
  printf '%s\n' '[gd_scene load_steps=2 format=3]' '' \
    '[ext_resource type="Script" path="res://moving.gd" id="1"]' '' \
    '[node name="World" type="Node3D"]' 'script = ExtResource("1")' 'place = "sway"' >"$root/main.tscn"
  cat >"$root/walk.json" <<JSON
{"scene":"res://main.tscn","settle":{"cap":0},"lead":{"slack":10},"segments":[${passes:-}
{"name":"fault","speed":3,"keys":[{"at":[200,1.7,0],"yaw":0},{"at":[201,1.7,0],"yaw":0}]}]}
JSON
  git init -q "$root" && git -C "$root" add . &&
    git -C "$root" -c user.name=t -c user.email=t@example.test commit -qm Fixture
  cd "$root" || return
  local killer=
  while ((SECONDS < end)); do
    turn=$((turn + 1))
    if [[ $lose == mid || $lose == end ]]; then
      lose_display "$root" & killer=$!
    fi
    out=$(bun "$code/packages/godot-cli/src/cli.ts" scene walk walk.json --resolution=640x360 \
      --render="$render" --fps=10 --out=".tmp/walk-$turn" 2>&1)
    local status=$?
    [[ -z $killer ]] || { kill "$killer" 2>/dev/null; wait "$killer" 2>/dev/null; }
    if ((status != 0)); then
      echo "worker $1 walk $turn exited $status: $(cut -c1-240 <<<"$out" | head -2 | tr '\n' ' ')"
      grep -lE '"ok": ?true' -r --include='*.result.json' .tmp | sed 's/^/  wrote ok: /'
      find .tmp -name 'walk.log' -exec grep -hE 'ERROR|XIO|X connection|fatal IO' {} + | sort | uniq -c | head -12
    fi
    while IFS= read -r log; do
      echo "HIT worker $1 walk $turn: $log"
      cp "$log" "$work/hits/$1-$turn-$(basename "$log")"
    done < <(grep -rlE 'PagedAllocator|Unreferenced static' --include='*.log' .tmp 2>/dev/null)
    rm -rf .tmp
  done
}
loops=()
for ((n = 1; n <= workers; n++)); do loop "$n" & loops+=($!); done
if [[ $lose == steal ]]; then
  thieves &
  thief=$!
fi
wait "${loops[@]}"
[[ -z ${thief:-} ]] || { pkill -P "$thief"; kill "$thief"; }

drawn=$(grep -l 'args:.*capture.gd' "$work"/probes/* | wc -l)
hits=$(find "$work/hits" -type f | wc -l)
for log in "$work"/hits/*; do
  [[ -f $log ]] || continue
  echo "::group::$log"; cat -n "$log"; echo '::endgroup::'
done
if [[ $probe == probe ]]; then
  echo '::group::first probe'; head -60 "$(grep -l 'args:.*capture.gd' "$work"/probes/* | head -1)"; echo '::endgroup::'
  grep -lE 'PagedAllocator|Unreferenced static' "$work"/probes/* | head -5 | while IFS= read -r file; do
    echo "::group::probe $file"; cat "$file"; echo '::endgroup::'
  done
  echo 'who called exit() or fork(), by its stack below the probe:'
  grep -hA3 -E '\] (exit|fork)' "$work"/probes/* | grep -vE 'probe.so|^\[|^--' | sort | uniq -c | sort -rn | head -20
fi
echo "RESULT $kind $probe lose=${lose:-none} code=$(basename "$code"): $hits hits in $drawn drawn Godots"
((hits == 0))
