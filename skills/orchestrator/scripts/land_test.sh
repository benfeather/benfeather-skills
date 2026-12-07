#!/usr/bin/env bash
# land_test.sh: land.sh's refusals when bringing the base in fails, a conflict told apart from a
# git hook refusing the merge or rebase, and the state each leaves the worktree in; and its wait for
# the PR's CI on the pinned commit: passing, failing, pending past --ci-timeout, no checks at all,
# and skipped with --no-ci. Offline: the remote is a local bare repository, a stub `gh` names
# another default branch and an open PR and serves each case's checks, and a stub `sleep` returns
# at once, logging each wait.
#
#   bash land_test.sh
set -euo pipefail

land=$(realpath "$(dirname "$0")/land.sh")
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/bin"
# The checks come from $GH_CI: check-runs<n>.json on the nth read, else check-runs.json, and
# status.json, each filtered by the --jq land.sh passes, as gh does.
cat >"$tmp/bin/gh" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
case "$1 $2" in
'repo view') echo trunk ;;
'pr list') echo "7 OPEN https://github.com/o/r/pull/7" ;;
'pr view') echo OPEN ;;
'api --paginate')
  case $3 in
  */check-runs\?*)
    n=$(($(cat "$GH_CI/reads" 2>/dev/null || echo 0) + 1))
    echo "$n" >"$GH_CI/reads"
    f=$GH_CI/check-runs$n.json
    [[ -f $f ]] || f=$GH_CI/check-runs.json
    ;;
  */status\?*) f=$GH_CI/status.json ;;
  *) echo "gh stub: no $3" >&2; exit 1 ;;
  esac
  jq -r "$5" "$f"
  ;;
*) echo "gh stub: no $*" >&2; exit 1 ;;
esac
STUB
# shellcheck disable=SC2016 # the stub expands them, not this script
printf '#!/bin/sh\necho "$1" >>"$GH_CI/slept"\n' >"$tmp/bin/sleep"
chmod +x "$tmp/bin/gh" "$tmp/bin/sleep"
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
  remote=$dir/remote.git
  remote_master=$(git -C "$remote" rev-parse master)
  export GH_CI=$dir/ci
  mkdir "$GH_CI"
  checks check-runs '[]'
  checks status '[]'
}

# Serves the JSON array $2 as the check runs, or statuses, in $GH_CI/$1.json (check-runs2: the
# runs on the second read).
checks() {
  local key=check_runs
  [[ $1 == status ]] && key=statuses
  printf '{"%s": %s}\n' "$key" "$2" >"$GH_CI/$1.json"
}
run() { printf '{"name": "%s", "status": "%s", "conclusion": %s}' "$@"; }
status() { printf '{"context": "%s", "state": "%s"}' "$@"; }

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

# Lands the task branch, keeping what it printed in $out; land.sh must land it.
lands() {
  out=$(cd "$main" && bash "$land" task --into master "$@" 2>&1) || fail "land.sh $* refused"
  grep -q '^landed ' <<<"$out" || fail "no landed line"
  git -C "$remote" merge-base --is-ancestor "$task_tip" master || fail "the remote master lacks the task"
}
expect_unlanded() {
  [[ $(git -C "$remote" rev-parse master) == "$remote_master" ]] || fail "the remote master moved"
  [[ -d $wt ]] || fail "the worktree was removed"
}
expect_waits() {
  [[ $(paste -sd ' ' - <"$GH_CI/slept" 2>/dev/null) == "$1" ]] || fail "the waits weren't \"$1\""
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

case='CI pending, then passing'
setup ci-pass clean
checks check-runs1 "[$(run check in_progress null)]"
checks check-runs "[$(run check completed '"success"'), $(run docs completed '"skipped"')]"
checks status "[$(status ext/ci success)]"
lands
expect_waits '15'
expect_output "checks passed on $(git -C "$remote" rev-parse --short=9 master): check, docs, ext/ci"

case='CI failing'
setup ci-fail clean
checks check-runs "[$(run check completed '"success"'), $(run lint completed '"failure"'), $(run slow queued null)]"
checks status "[$(status ext/ci error)]"
land_refuses
expect_code CI_FAILED
expect_output ': lint, ext/ci. Nothing landed'
expect_unlanded

case='CI pending past the timeout'
setup ci-timeout clean
checks check-runs "[$(run check completed '"success"'), $(run slow in_progress null)]"
land_refuses --ci-timeout 30
expect_code CI_TIMEOUT
expect_output 'after 30s: slow.'
expect_waits '15 15'
expect_unlanded

case='no checks'
setup ci-none clean
land_refuses
expect_code NO_CHECKS
expect_output 'within 120s of the push'
expect_waits '15 15 15 15 15 15 15 15'
expect_unlanded

case='--no-ci'
setup ci-skipped clean
lands --no-ci
[[ ! -e $GH_CI/reads ]] || fail "it read the checks"

((failures == 0)) || exit 1
echo "land_test: ok"
