#!/usr/bin/env bash
# #107's real past case: #88's `88-move-godot` at bf7d14d^ (9e77226), pushed, which the local gate
# passed while CI failed with 10 complexity findings. In a throwaway clone of this repository:
# origin/88-move-godot is the branch's upstream at 9e77226 and origin/master is master as #88 forked
# from it (e2f48c4). Each package's suite runs with ImageMagick 7's `magick` hidden from PATH, as on
# CI's Ubuntu runner, keeping coverage when machine-bound tests fail. Then the old root `fallow`
# command (fallow's default base, the upstream) and this worktree's scripts/fallow-audit.sh.
#
#   bash .agents/worklogs/107-past-case.sh
set -euo pipefail

here=$(git rev-parse --show-toplevel)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
clone=$tmp/clone
git clone -q --no-checkout "$here" "$clone"
cd "$clone"
git checkout -q -b 88-move-godot 9e77226
git update-ref refs/remotes/origin/master e2f48c4
git update-ref refs/remotes/origin/88-move-godot 9e77226
git config branch.88-move-godot.remote origin
git config branch.88-move-godot.merge refs/heads/88-move-godot
bun install --frozen-lockfile >/dev/null 2>&1

shadow=$tmp/shadow path=''
IFS=: read -ra dirs <<<"$PATH"
for dir in "${dirs[@]}"; do
  if [[ -x $dir/magick ]]; then
    copy=$shadow/$(printf '%s' "$dir" | tr / _)
    mkdir -p "$copy"
    for entry in "$dir"/*; do
      [[ $(basename "$entry") == magick ]] || ln -s "$entry" "$copy/"
    done
    dir=$copy
  fi
  path=${path:+$path:}$dir
done
for package in packages/*/; do
  (cd "$package" && PATH=$path bun --bun vitest run --coverage --coverage.reportOnFailure 2>&1 |
    grep -E 'Test Files' | sed "s|^|$package: |") || true
done
scripts/merge-coverage.sh
export PATH=$clone/node_modules/.bin:$PATH

summary() { grep -E 'Audit scope|changed file|above threshold|image/(crop|numbers)' | cut -c1-140; }
echo '--- old: fallow audit --gate all'
status=0
fallow audit --gate all 2>&1 | summary || true
fallow audit --gate all >/dev/null 2>&1 || status=$?
echo "old exit: $status"
echo '--- new: scripts/fallow-audit.sh'
status=0
bash "$here/scripts/fallow-audit.sh" 2>&1 | summary || true
bash "$here/scripts/fallow-audit.sh" >/dev/null 2>&1 || status=$?
echo "new exit: $status"
