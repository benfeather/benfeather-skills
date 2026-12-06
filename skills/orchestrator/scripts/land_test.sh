#!/usr/bin/env bash
# land_test.sh: land.sh's refusals when bringing the base in fails, a conflict told apart from a
# git hook refusing the merge or rebase, and the state each leaves the worktree in. Offline: the
# remote is a local bare repository and a stub `gh` names another default branch.
#
#   bash land_test.sh
set -euo pipefail

land=$(realpath "$(dirname "$0")/land.sh")
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/bin"
printf '#!/bin/sh\necho trunk\n' >"$tmp/bin/gh"
chmod +x "$tmp/bin/gh"
export PATH="$tmp/bin:$PATH" GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
failures=0 shown=''

# A fresh repository in $tmp/$1: master and a task branch `task` in its own worktree ($wt), each
# with a commit the other lacks, both changing file f when $2 is "conflict".
setup() {
  local dir=$tmp/$1 shared=other
  [[ $2 == conflict ]] && shared=f
  git init -q --bare "$dir/remote.git"
  main=$dir/main wt=$dir/wt
  git init -q -b master "$main"
  git -C "$main" remote add origin "$dir/remote.git"
  echo base >"$main/f" && git -C "$main" add f && git -C "$main" commit -qm base
  git -C "$main" worktree add -q -b task "$wt"
  echo task >"$wt/$shared" && git -C "$wt" add . && git -C "$wt" commit -qm task
  echo master >"$main/f" && git -C "$main" commit -qam master
  git -C "$main" push -q -u origin master
  task_tip=$(git -C "$wt" rev-parse HEAD)
}

# Gives the repository a hook that prints a line and refuses.
hook() {
  printf '#!/bin/sh\necho "hook refused: busy"\nexit 1\n' >"$main/.git/hooks/$1"
  chmod +x "$main/.git/hooks/$1"
}

# Lands the task branch, keeping what it printed in $out; land.sh must refuse.
land_refuses() {
  if out=$(cd "$main" && bash "$land" task --into master "$@" 2>&1); then
    fail "land.sh $* succeeded"
  fi
}

# Reports a failed expectation, with land.sh's output once per case.
fail() {
  echo "FAIL ($case): $1" >&2
  [[ $shown == "$case" ]] || printf '%s\n' "$out" | sed 's/^/  | /' >&2
  shown=$case failures=$((failures + 1))
}
expect_code() { grep -q "^land: $1: " <<<"$out" || fail "no $1 refusal"; }
expect_output() { grep -qF "$1" <<<"$out" || fail "the output lacks \"$1\""; }
expect_untouched() {
  [[ $(git -C "$wt" rev-parse HEAD) == "$task_tip" ]] || fail "the task branch moved"
  [[ -z $(git -C "$wt" status --porcelain) ]] || fail "the worktree is dirty"
  [[ ! -e $(git -C "$wt" rev-parse --path-format=absolute --git-path MERGE_HEAD) ]] ||
    fail "a merge is in progress"
  [[ ! -e $(git -C "$wt" rev-parse --path-format=absolute --git-path rebase-merge) ]] ||
    fail "a rebase is in progress"
}

case='clean merge'
setup clean-merge clean
# shellcheck disable=SC2016 # land.sh's check expands it, not this script
land_refuses --check 'echo "checked $LAND_COMMIT"; false'
expect_code CHECK_FAILED
expect_output "checked $(git -C "$wt" rev-parse HEAD)"
git -C "$wt" merge-base --is-ancestor master HEAD || fail "master wasn't merged in"

case='merge conflict'
setup merge-conflict conflict
land_refuses
expect_code MERGE_CONFLICT
[[ -n $(git -C "$wt" diff --name-only --diff-filter=U) ]] || fail "the conflict isn't left to resolve"

case='merge hook'
setup merge-hook clean
hook pre-merge-commit
land_refuses
expect_code HOOK_FAILED
expect_output 'hook refused: busy'
expect_untouched

case='rebase conflict'
setup rebase-conflict conflict
land_refuses --rebase
expect_code MERGE_CONFLICT
expect_untouched

case='rebase hook'
setup rebase-hook clean
hook pre-rebase
land_refuses --rebase
expect_code HOOK_FAILED
expect_output 'hook refused: busy'
expect_untouched

((failures == 0)) || exit 1
echo "land_test: ok"
