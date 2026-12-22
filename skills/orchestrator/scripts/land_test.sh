#!/usr/bin/env bash
# land_test.sh: land.sh's refusals when bringing the base in fails, a conflict told apart from a
# git hook refusing the merge or rebase, and the state each leaves the worktree in; and its wait for
# the PR's CI on the pinned commit: passing, failing, pending past --ci-timeout, no checks at all,
# and skipped with --no-ci; the frozen install of each lockfile the base changed, before the
# merge commit's hooks and the check, and named in a conflict's refusal; and the cleanup of a T3 Code worktree, outside the repository on a branch T3 named. Offline: the remote is a local bare repository, a stub `gh` names another default branch
# and an open PR and serves each case's checks, a stub `sleep` returns at once, logging each wait,
# and stub `bun`, `npm` and `pnpm` log each install, run the package's `prepare` script unless
# given --ignore-scripts, as the real ones do, and copy the lockfile into node_modules.
#
#   bash land_test.sh
set -euo pipefail

land=$(realpath "$(dirname "$0")/land.sh")
# By its real path: macOS's /var/folders is a link, which a script's own $PWD resolves
tmp=$(cd "$(mktemp -d)" && pwd -P)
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
# Fails when $GH_CI/install-fails exists, as a frozen install of a stale lockfile does.
cat >"$tmp/bin/bun" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
dir=${PWD#"$WT"}
dir=${dir#/}
echo "${0##*/} $* in ${dir:-.}" >>"$GH_CI/installed"
[[ ! -e $GH_CI/install-fails ]] || { echo "lockfile had changes, but lockfile is frozen"; exit 1; }
if [[ " $* " != *' --ignore-scripts '* && -f package.json ]]; then
  prepare=$(jq -r '.scripts.prepare // empty' package.json)
  [[ -z $prepare ]] || sh -c "$prepare"
fi
declare -A lock=([bun]=bun.lock [npm]=package-lock.json [pnpm]=pnpm-lock.yaml)
mkdir -p node_modules
cp "${lock[${0##*/}]}" node_modules/.lock
STUB
ln -s bun "$tmp/bin/npm"
ln -s bun "$tmp/bin/pnpm"
chmod +x "$tmp/bin/gh" "$tmp/bin/sleep" "$tmp/bin/bun"
export PATH="$tmp/bin:$PATH" GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
failures=0 shown=''

# A fresh repository in $tmp/$1: master and a task branch ($branch, `task` unless $4 names one) in
# its own worktree ($wt, $3 or beside the main checkout), each with a commit the other lacks, both
# changing file f when $2 is "conflict".
setup() {
  local dir=$tmp/$1 shared=other
  [[ $2 == conflict ]] && shared=f
  git init -q --bare "$dir/remote.git"
  main=$dir/main wt=${3:-$dir/wt} branch=${4:-task}
  git init -q -b master "$main"
  git -C "$main" remote add origin "$dir/remote.git"
  echo base >"$main/f" && echo node_modules/ >"$main/.gitignore"
  git -C "$main" add f .gitignore && git -C "$main" commit -qm base
  git -C "$main" worktree add -q -b "$branch" "$wt"
  echo task >"$wt/$shared" && git -C "$wt" add . && git -C "$wt" commit -qm task
  echo master >"$main/f" && git -C "$main" commit -qam master
  git -C "$main" push -q -u origin master
  task_tip=$(git -C "$wt" rev-parse HEAD)
  remote=$dir/remote.git
  remote_master=$(git -C "$remote" rev-parse master)
  export GH_CI=$dir/ci WT=$wt
  mkdir "$GH_CI"
  checks check-runs '[]'
  checks status '[]'
}

# Adds each lockfile path on master, pushed, as #103's master gained a workspace package.
base_locks() {
  local path
  for path; do
    mkdir -p "$main/$(dirname "$path")"
    echo "$case" >"$main/$path"
    git -C "$main" add "$path"
  done
  git -C "$main" commit -qm locks
  git -C "$main" push -q origin master
  remote_master=$(git -C "$remote" rev-parse master)
}
expect_installs() {
  [[ $(paste -sd ';' - 2>/dev/null <"$GH_CI/installed") == "$1" ]] || fail "the installs weren't \"$1\""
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
  if out=$(cd "$main" && bash "$land" "$branch" --into master "$@" 2>&1); then
    fail "land.sh $* succeeded"
  fi
}

# Lands the task branch, keeping what it printed in $out; land.sh must land it, merged or rebased.
lands() {
  out=$(cd "$main" && bash "$land" "$branch" --into master "$@" 2>&1) || fail "land.sh $* refused"
  grep -q '^landed ' <<<"$out" || fail "no landed line"
  ! git -C "$main" cherry "$(git -C "$remote" rev-parse master)" "$task_tip" | grep -q '^+' ||
    fail "the remote master lacks the task"
}
expect_unlanded() {
  [[ $(git -C "$remote" rev-parse master) == "$remote_master" ]] || fail "the remote master moved"
  [[ -d $wt ]] || fail "the worktree was removed"
}
expect_waits() {
  [[ $(paste -sd ' ' - 2>/dev/null <"$GH_CI/slept") == "$1" ]] || fail "the waits weren't \"$1\""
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
expect_installs ''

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

# #103: merging master changed bun.lock, so the check ran on the dependencies installed before.
case='lockfile merged'
setup lock-merge clean
base_locks bun.lock web/package-lock.json app/pnpm-lock.yaml
lands --no-ci --check 'cmp bun.lock node_modules/.lock && cmp web/package-lock.json web/node_modules/.lock'
expect_installs 'pnpm install --frozen-lockfile --ignore-scripts in app;bun install --frozen-lockfile --ignore-scripts in .;npm ci --ignore-scripts in web'

# #155: the merge commit's hook judges the merged tree on the dependencies of its lockfile.
case='lockfile installed before the merge hook'
setup lock-hook clean
base_locks bun.lock
printf '#!/bin/sh\ncmp bun.lock node_modules/.lock\n' >"$main/.git/hooks/pre-merge-commit"
chmod +x "$main/.git/hooks/pre-merge-commit"
lands --no-ci
expect_installs 'bun install --frozen-lockfile --ignore-scripts in .'

case='lockfile rebased'
setup lock-rebase clean
base_locks web/package-lock.json
lands --no-ci --rebase --check 'cmp web/package-lock.json web/node_modules/.lock'
expect_installs 'npm ci --ignore-scripts in web'

case='lockfile merged by hand after a conflict'
setup lock-conflict conflict
base_locks bun.lock
land_refuses
expect_code MERGE_CONFLICT
expect_output 'run bun install --frozen-lockfile --ignore-scripts in . before git commit'
echo resolved >"$wt/f" && git -C "$wt" add f && git -C "$wt" commit -q --no-edit
task_tip=$(git -C "$wt" rev-parse HEAD)
lands --no-ci --check 'cmp bun.lock node_modules/.lock'
expect_installs 'bun install --frozen-lockfile --ignore-scripts in .'

# #144: a `prepare` script that installs git hooks writes into the .git every worktree shares,
# before the landing is pushed or even if it's refused.
case='lifecycle scripts skipped'
setup lock-scripts clean
for lockfile in bun.lock web/package-lock.json app/pnpm-lock.yaml; do
  dir=$main/$(dirname "$lockfile")
  mkdir -p "$dir"
  # shellcheck disable=SC2016 # the stub's shell expands it, not this script
  echo '{"scripts": {"prepare": "touch \"$(git rev-parse --git-common-dir)/prepared\""}}' >"$dir/package.json"
  git -C "$main" add "$dir/package.json"
done
base_locks bun.lock web/package-lock.json app/pnpm-lock.yaml
lands --no-ci --check 'cmp bun.lock node_modules/.lock'
[[ ! -e $main/.git/prepared ]] || fail "a prepare script ran"

case='install failing'
setup lock-fail clean
base_locks bun.lock
touch "$GH_CI/install-fails"
land_refuses --no-ci --check true
expect_code INSTALL_FAILED
expect_output 'lockfile is frozen'
expect_unlanded
expect_untouched

# #125: T3 Code makes a worker's worktree outside the repository, unlocked, on a branch it names,
# and the orchestrator lands it from the main checkout.
case='T3 worktree outside the repository'
setup t3 clean "$tmp/t3/worktrees/project/t3-1a2b" chore/t3-1a2b
mkdir "$wt/node_modules" && touch "$wt/node_modules/.installed"
lands --no-ci
[[ ! -e $wt ]] || fail "the T3 worktree is still on disk"
! git -C "$main" worktree list --porcelain | grep -qF "$wt" || fail "git still lists the T3 worktree"
! git -C "$main" rev-parse -q --verify "refs/heads/$branch" >/dev/null || fail "the local branch is kept"
[[ -z $(git -C "$remote" branch --list "$branch") ]] || fail "the remote branch is kept"

((failures == 0)) || exit 1
echo "land_test: ok"
