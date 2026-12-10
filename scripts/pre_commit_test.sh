#!/usr/bin/env bash
# pre_commit_test.sh: .githooks/pre-commit, installed by the root package's `prepare` script, in a
# throwaway repository: it refuses an unformatted worklog (the one fixed in deb4aff) naming
# `bun run fmt:fix`, judges what is staged rather than the working tree, works from a linked
# worktree, and lets a formatted file, an ignored or unsupported one, a deletion and an automatic
# merge through. Offline: oxfmt is this repository's node_modules. The gate runs it as
# `bun run hooks`.
#
#   bash scripts/pre_commit_test.sh
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
failures=0 shown='' out='' case=''
repo=$tmp/repo worklog=.agents/worklogs/61-protocol-state.md

# Reports a failed expectation, with the commit's output once per case.
fail() {
  echo "FAIL ($case): $1" >&2
  [[ $shown == "$case" ]] || printf '%s\n' "$out" | sed 's/^/  | /' >&2
  shown=$case failures=$((failures + 1))
}
expect_output() { grep -qF -- "$1" <<<"$out" || fail "the output lacks \"$1\""; }

# The worklog's shape before deb4aff: a list straight after its lead-in line, which oxfmt spaces.
unformatted() { printf '# 61-protocol-state\n\nDecisions:\n- JSON that is no object is no record.\n'; }
formatted() { printf '# 61-protocol-state\n\nDecisions:\n\n- JSON that is no object is no record.\n'; }

# Commits what is staged in $dir (default $repo), passing git commit any further arguments; the
# output lands in $out.
dir=''
commit() { out=$(git -C "${dir:-$repo}" commit -q -m "$case" "$@" 2>&1); }
commits() { commit || fail "the commit was refused"; }
# Fails unless the commit (with $COMMIT_ARGS) is refused, HEAD staying put, the output naming each
# of its arguments.
refuses() {
  local before
  before=$(git -C "${dir:-$repo}" rev-parse HEAD)
  if commit ${COMMIT_ARGS:+"$COMMIT_ARGS"}; then fail "the commit went through"; fi
  for expected in "$@"; do expect_output "$expected"; done
  [[ $(git -C "${dir:-$repo}" rev-parse HEAD) == "$before" ]] || fail "the refused commit moved HEAD"
}
stage() { mkdir -p "$(dirname "$repo/$1")" && $2 >"$repo/$1" && git -C "$repo" add "$1"; }

git init -q -b master "$repo"
mkdir -p "$repo/scripts" "$repo/.githooks"
cp "$root/package.json" "$root/.oxfmtrc.json" "$root/.gitignore" "$repo/"
cp "$root/scripts/install-hooks.sh" "$repo/scripts/"
cp "$root/.githooks/pre-commit" "$repo/.githooks/"
ln -s "$root/node_modules" "$repo/node_modules"
(cd "$repo" && bun run --silent prepare)
git -C "$repo" add package.json .oxfmtrc.json .gitignore scripts .githooks
case='setup' out=''
commits

case='the deb4aff worklog'
stage "$worklog" unformatted
refuses "$worklog" 'bun run fmt:fix'

case='formatted worklog'
stage "$worklog" formatted
commits

case='staged unformatted, working tree formatted'
stage notes.md unformatted
formatted >"$repo/notes.md"
refuses notes.md

case='staged formatted, working tree unformatted'
git -C "$repo" add notes.md
unformatted >"$repo/notes.md"
commits

case='commit -a' # git hands the hook a temporary index
COMMIT_ARGS=-a refuses notes.md
git -C "$repo" checkout -q -- notes.md

case='ignored and unsupported files'
stage CHANGELOG.md unformatted
printf 'echo  hi\n' >"$repo/run.sh"
git -C "$repo" add run.sh
commits

case='deletion'
git -C "$repo" rm -q notes.md
commits

case='linked worktree without node_modules'
dir=$tmp/side
git -C "$repo" worktree add -q -b side "$dir"
unformatted >"$dir/side.md"
git -C "$dir" add side.md
refuses 'bun install'

case='linked worktree'
ln -s "$root/node_modules" "$dir/node_modules"
refuses side.md 'bun run fmt:fix'
formatted >"$dir/side.md"
git -C "$dir" add side.md
commits
dir=''

case='automatic merge'
stage master.md formatted
commits
out=$(git -C "$repo" merge -q --no-edit side 2>&1) || fail "git merge side failed"
[[ -n $(git -C "$repo" rev-parse -q --verify HEAD^2) ]] || fail "git merge made no merge commit"

if ((failures > 0)); then
  echo "pre_commit_test: $failures failed" >&2
  exit 1
fi
echo 'pre_commit_test: all passed'
