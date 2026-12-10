#!/usr/bin/env bash
# fallow_audit_test.sh: fallow-audit.sh, with this repository's fallow, in a throwaway repository
# whose origin is a local bare repository. A pushed branch adding a function over the complexity
# bound (#88's `88-move-godot` before bf7d14d, which the local gate passed while CI failed) fails
# the audit, from the checkout and from a linked worktree, where fallow's own default base, the
# branch's upstream, finds no changed file; master in step with origin passes; a missing
# origin/master fails naming `git fetch`. Offline. The root `fallow` script runs it first.
#
#   bash scripts/fallow_audit_test.sh
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
audit=$root/scripts/fallow-audit.sh
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
export PATH=$root/node_modules/.bin:$PATH
failures=0 shown='' out='' case='' status=0

# Reports a failed expectation, with the audit's output once per case.
fail() {
  echo "FAIL ($case): $1" >&2
  [[ $shown == "$case" ]] || printf '%s\n' "$out" | sed 's/^/  | /' >&2
  shown=$case failures=$((failures + 1))
}
expect_output() { grep -qF -- "$1" <<<"$out" || fail "the output lacks \"$1\""; }
# Runs a command in $1, its output landing in $out and its exit status in $status.
run_in() {
  local dir=$1
  shift
  status=0
  out=$(cd "$dir" && "$@" 2>&1) || status=$?
}
passes() { ((status == 0)) || fail "it exited $status, expected 0"; }
fails() { ((status != 0)) || fail "it exited 0, expected a failure"; }

repo=$tmp/repo
git init -q --bare "$tmp/remote.git"
git init -q -b master "$repo"
git -C "$repo" remote add origin "$tmp/remote.git"
mkdir -p "$repo/src" "$repo/node_modules"
printf '{"name":"t","private":true,"type":"module","main":"src/index.ts"}\n' >"$repo/package.json"
printf '{"health":{"maxCyclomatic":3,"maxCognitive":3}}\n' >"$repo/.fallowrc.json"
printf 'node_modules/\n' >"$repo/.gitignore"
printf 'export const step = (n: number): number => n + 1;\n' >"$repo/src/index.ts"
git -C "$repo" add -A
git -C "$repo" commit -qm base
git -C "$repo" push -q -u origin master

case='master in step with origin'
run_in "$repo" "$audit"
passes

git -C "$repo" switch -qc regress
cat >"$repo/src/index.ts" <<'EOF'
export const step = (n: number): number => {
  if (n > 1) return 1;
  if (n > 2) return 2;
  if (n > 3) return 3;
  if (n > 4) return 4;
  return n;
};
EOF
git -C "$repo" commit -qam regress
git -C "$repo" push -q -u origin regress

case="fallow's default base on the pushed branch (the premise)"
run_in "$repo" fallow audit --gate all
passes
expect_output '0 changed files'

case='the pushed branch'
run_in "$repo" "$audit"
fails
expect_output 'High complexity functions'
expect_output 'src/index.ts'

case='the pushed branch from a linked worktree'
git -C "$repo" worktree add -q -b regress-copy "$tmp/worktree" regress
git -C "$tmp/worktree" push -q -u origin regress-copy
mkdir -p "$tmp/worktree/node_modules"
run_in "$tmp/worktree" "$audit"
fails
expect_output 'High complexity functions'

case='no origin/master'
git -C "$repo" update-ref -d refs/remotes/origin/master
run_in "$repo" "$audit"
fails
expect_output 'no origin/master'
expect_output 'git fetch origin master'

if ((failures)); then
  echo "fallow_audit_test: $failures failure(s)" >&2
  exit 1
fi
echo "fallow_audit_test: ok"
