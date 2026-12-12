#!/usr/bin/env bash
# land.sh: land a task branch on its base through a GitHub PR, from any checkout of the repository.
#
#   land.sh <branch> [--into <base>] [--title <title>] [--body-file <file>] [--closes <n>]...
#           [--check '<cmd>'] [--before-cleanup '<cmd>'] [--after-land '<cmd>'] [--rebase] [--allow-default]
#           [--ci-timeout <seconds>] [--no-ci]
#
# In order: bring the base into the branch in its worktree (a merge, or a rebase with --rebase), and
# pin the commit that comes of it and the base's tip; run the frozen install of each lockfile (Bun,
# npm, pnpm) that the base changed, in its folder, without lifecycle scripts (for a merge, before
# the merge commit, so its hooks run on those dependencies); run --check there on
# that commit; push the branch; open its PR, or reuse the open one; wait for every check on the pinned commit to pass
# (--ci-timeout, 1800 by default; --no-ci skips it, for a repository without CI); push the pinned
# commit to the remote base, leased on the remote tip it fetched; fast-forward the base's checkout to it; run --after-land there; close
# each --closes issue when the base isn't the default branch; then run --before-cleanup in the
# worktree and remove the worktree and the branch, locally and on the remote. Each command runs in
# bash with LAND_BRANCH, LAND_BASE, LAND_COMMIT (the pinned commit) and LAND_FROM (the base's tip
# before the landing) set. A check that prints a `Checked: <sha>` line names the commit it judged,
# which must be the pinned one. A refusal prints `land: <CODE>: <what to do>` and exits 1, having
# changed nothing past the step it names. A success ends with one `landed ...` line.
set -euo pipefail

die() {
  echo "land: $1: $2" >&2
  exit 1
}
say() { echo "land: $*"; }
warn() { say "warning: $*"; }
# A command that fails outside die (set -e) still names itself.
trap 'echo "land: FAILED: line $LINENO exited $?" >&2' ERR

usage() {
  sed -n '4,5p' "$0" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

branch='' base='' title='' body_file='' check='' before_cleanup='' after_land='' rebase=0 allow_default=0
ci=1 ci_timeout=1800
closes=()
while (($# > 0)); do
  case $1 in
  --into) base=${2:?--into takes a branch}; shift 2 ;;
  --title) title=${2:?--title takes a title}; shift 2 ;;
  --body-file) body_file=${2:?--body-file takes a file}; shift 2 ;;
  --closes) closes+=("${2:?--closes takes an issue number}"); shift 2 ;;
  --check) check=${2:?--check takes a command}; shift 2 ;;
  --before-cleanup) before_cleanup=${2:?--before-cleanup takes a command}; shift 2 ;;
  --after-land) after_land=${2:?--after-land takes a command}; shift 2 ;;
  --rebase) rebase=1; shift ;;
  --allow-default) allow_default=1; shift ;;
  --ci-timeout) ci_timeout=${2:?--ci-timeout takes seconds}; shift 2 ;;
  --no-ci) ci=0; shift ;;
  -h | --help) usage ;;
  -*) die USAGE "unknown flag $1" ;;
  *)
    [[ -z $branch ]] || die USAGE "one branch only, not $branch and $1"
    branch=$1
    shift
    ;;
  esac
done
[[ -n $branch ]] || usage
for n in "${closes[@]}"; do
  [[ $n =~ ^[0-9]+$ ]] || die USAGE "--closes takes an issue number, not $n"
done
[[ $ci_timeout =~ ^[0-9]+$ ]] || die USAGE "--ci-timeout takes whole seconds, not $ci_timeout"
[[ -z $body_file || -f $body_file ]] || die USAGE "no body file $body_file"
[[ -z $body_file ]] || body_file=$(realpath "$body_file")

# ---- Where things are ----

common=$(git rev-parse --path-format=absolute --git-common-dir) || die USAGE "not in a git repository"
main=$(dirname "$common")

# The checkout that has a branch checked out, or nothing.
checkout_of() {
  git -C "$main" worktree list --porcelain | awk -v want="branch refs/heads/$1" '
    /^worktree / { path = substr($0, 10) }
    $0 == want && found == "" { found = path }
    END { if (found != "") print found }'  # reads to the end: an early exit would SIGPIPE git under pipefail
}
tip() { git -C "$main" rev-parse "refs/heads/$1"; }

[[ -n $base ]] || base=$(git -C "$main" branch --show-current)
[[ -n $base ]] || die USAGE "the main checkout is on no branch: pass --into <base>"
[[ $branch != "$base" ]] || die USAGE "$branch is its own base"
for b in "$branch" "$base"; do
  git -C "$main" rev-parse --verify -q "refs/heads/$b" >/dev/null || die USAGE "no branch $b"
done
wt=$(checkout_of "$branch")
[[ -n $wt ]] || die NO_WORKTREE "$branch has no worktree to bring $base in and run the check in"
[[ $wt != "$main" ]] || die USAGE "$branch is the main checkout's branch: land a task branch"
base_wt=$(checkout_of "$base")
remote=$(git -C "$main" config "branch.$base.remote" || echo origin)

# The GitHub repository the push goes to: the push remote's, not gh's default remote (#336).
push_url=$(git -C "$main" remote get-url --push "$remote") || die USAGE "no remote $remote"
repo=$(sed -E 's#\.git/?$##; s#^.*[:/]([^/:]+/[^/:]+)$#\1#' <<<"$push_url")
[[ $repo == */* ]] || die USAGE "can't read owner/repo from $remote's push URL $push_url"
default=$(gh repo view "$repo" --json defaultBranchRef --jq .defaultBranchRef.name) ||
  die GH_FAILED "gh repo view $repo failed"
[[ $branch != "$default" ]] || die USAGE "$branch is $repo's default branch: land a task branch"
if [[ $base == "$default" && $allow_default == 0 ]]; then
  die DEFAULT_BRANCH "$base is $repo's default branch. Landing pushes it: pass --allow-default once the user has consented to this push."
fi

[[ -z $(git -C "$wt" status --porcelain) ]] ||
  die DIRTY "$wt has uncommitted changes or untracked files: commit or remove them, then land again"

# ---- 1. Bring the base in, and pin the commit and the base's tip ----

git -C "$main" fetch -q "$remote" "$base" || die FETCH_FAILED "git fetch $remote $base failed"
remote_tip=$(git -C "$main" rev-parse "$remote/$base")
if ! git -C "$main" merge-base --is-ancestor "$remote_tip" "refs/heads/$base"; then
  die BASE_BEHIND "$remote/$base has commits $base lacks: bring them into $base's checkout (${base_wt:-none}) first"
fi
# The remote branch as it stands, for the lease a rebased push takes (empty: it must not exist).
remote_branch=$(git -C "$main" ls-remote "$remote" "refs/heads/$branch" | cut -f1) ||
  die FETCH_FAILED "git ls-remote $remote failed"
# A rebased push replaces the remote branch, so it must hold nothing the local branch lacks.
if ((rebase)) && [[ -n $remote_branch ]]; then
  if ! { git -C "$main" fetch -q "$remote" "refs/heads/$branch" &&
    git -C "$wt" merge-base --is-ancestor "$remote_branch" HEAD; }; then
    die REMOTE_AHEAD "$remote/$branch (${remote_branch:0:9}) has commits $branch lacks: bring them in, then land again"
  fi
fi
# Sets install to the frozen install of lockfile $1 (Bun, npm, pnpm), or fails for another file.
# --ignore-scripts: a lifecycle script such as a hook-installing `prepare` writes into the .git
# every worktree shares, before the landing is pushed or even if it's refused (#144).
install_for() {
  case ${1##*/} in
  bun.lock | bun.lockb) install=(bun install --frozen-lockfile --ignore-scripts) ;;
  package-lock.json) install=(npm ci --ignore-scripts) ;;
  pnpm-lock.yaml) install=(pnpm install --frozen-lockfile --ignore-scripts) ;;
  *) return 1 ;;
  esac
}
# Prints `<install> in <folder>` for each lockfile among the paths on stdin.
installs_of() {
  local path
  while IFS= read -r path; do
    if [[ -n $path ]] && install_for "$path"; then echo "${install[*]} in $(dirname "$path")"; fi
  done
}
# Runs the frozen install of each lockfile among the paths on stdin that this landing hasn't
# installed yet; on a failure, prints its last lines and returns 1 with the install in $failed.
installed=$'\n' failed=''
install_changed() {
  local lockfile dir
  while IFS= read -r lockfile; do
    [[ -n $lockfile && $installed != *$'\n'"$lockfile"$'\n'* ]] || continue
    install_for "$lockfile" || continue
    dir=$(dirname "$lockfile")
    say "$lockfile changed: ${install[*]} in $dir"
    if ! (cd "$wt/$dir" && "${install[@]}") >"$out" 2>&1; then
      tail -n 20 "$out" | sed 's/^/  | /' >&2
      failed="${install[*]} failed in $wt/$dir"
      return 1
    fi
    installed+="$lockfile"$'\n'
  done
}
refuse_install() {
  die INSTALL_FAILED "$failed after bringing $base in: fix the cause its last lines above name (a lockfile out of step with its manifests needs a fresh install, committed), then land again"
}

# Refuses the failed $1 (merge or rebase) of the base, git's output in $out: a conflict when paths
# are unmerged, else a hook (or git itself) refused it, so it is undone and $wt is as it was.
refuse_bring() {
  local unmerged installs
  unmerged=$(git -C "$wt" diff --name-only --diff-filter=U | paste -sd ' ' -)
  if [[ -d $(git -C "$wt" rev-parse --path-format=absolute --git-path rebase-merge) ]]; then
    git -C "$wt" rebase --abort
  elif [[ -z $unmerged ]] && git -C "$wt" rev-parse -q --verify MERGE_HEAD >/dev/null; then
    git -C "$wt" merge --abort
  fi
  if [[ -n $unmerged && $1 == rebase ]]; then
    die MERGE_CONFLICT "rebasing $branch on $base conflicts in $unmerged (rebase aborted): merge it by hand in $wt, or land without --rebase"
  elif [[ -n $unmerged ]]; then
    # git commit's hooks judge the merged tree, so they need the dependencies of its lockfiles.
    installs=$(git -C "$wt" diff --name-only HEAD | installs_of | paste -sd ';' - | sed 's/;/; /g')
    die MERGE_CONFLICT "merging $base into $branch conflicts in $unmerged, left in progress in $wt: resolve and git add there, ${installs:+run $installs before git commit so its hooks run on the merged dependencies, }git commit, then land again"
  fi
  tail -n 20 "$out" | sed 's/^/  | /' >&2
  die HOOK_FAILED "bringing $base into $branch has no conflicts, but a git hook (or git itself) refused the $1, so it's undone and $wt is as it was: fix the cause its last lines above name, then land again"
}
out=$(mktemp)
trap 'rm -f "$out"' EXIT
base_tip=$(tip "$base")
before=$(git -C "$wt" rev-parse HEAD)
if ! git -C "$wt" merge-base --is-ancestor "$base_tip" HEAD; then
  message="Merge branch '$base' into $branch"
  if ((rebase == 0)); then
    # A probe merge puts the merged tree on disk without running a hook, so each lockfile it changes
    # is installed before the real merge's hooks judge that tree (#155). A rebase runs no
    # pre-commit hook, so its installs wait for step 2.
    if ! git -C "$wt" merge -q --no-commit --no-ff -m "$message" "$base_tip" >"$out" 2>&1; then
      refuse_bring merge
    fi
    install_changed < <(git -C "$wt" diff --name-only --diff-filter=d HEAD) || {
      git -C "$wt" merge --abort
      refuse_install
    }
    git -C "$wt" merge --abort
    bring=(merge -q --no-edit -m "$message" "$base_tip")
  else
    bring=(rebase -q "$base_tip")
  fi
  # Not `||`: set -e stays on in refuse_bring, so a failed abort can't pass as undone.
  if ! git -C "$wt" "${bring[@]}" >"$out" 2>&1; then refuse_bring "${bring[0]}"; fi
  say "brought $base (${base_tip:0:9}) into $branch"
fi
checked=$(git -C "$wt" rev-parse HEAD)
git -C "$wt" merge-base --is-ancestor "$base_tip" "$checked" ||
  die UNCHECKED_HEAD "$branch's HEAD ${checked:0:9} lacks $base's tip ${base_tip:0:9}: land again"
export LAND_BRANCH=$branch LAND_BASE=$base LAND_COMMIT=$checked LAND_FROM=$base_tip

# ---- 2. Install the dependencies of each lockfile the base changed ----

# The branch before the base came in: its HEAD before this landing, or that HEAD's first parent
# when it is a merge, as a hand-resolved MERGE_CONFLICT or a landing refused after its merge leaves it.
own=$before
if git -C "$wt" rev-parse -q --verify "$before^2" >/dev/null; then own=$(git -C "$wt" rev-parse "$before^1"); fi
install_changed < <(git -C "$wt" diff --name-only --diff-filter=d "$own" "$checked") || refuse_install

# ---- 3. Check the pinned commit ----

if [[ -n $check ]]; then
  say "check: $check"
  (cd "$wt" && bash -c "$check") | tee "$out" ||
    die CHECK_FAILED "the check failed in $wt: fix and commit there, then land again"
  said=$(sed -nE 's/^Checked: ([0-9a-f]{40}).*/\1/p' "$out" | tail -n 1)
  [[ -z $said || $said == "$checked" ]] ||
    die UNCHECKED_HEAD "the check judged ${said:0:9}, not the pinned ${checked:0:9}: land again"
fi
[[ $(tip "$branch") == "$checked" && $(git -C "$wt" rev-parse HEAD) == "$checked" ]] ||
  die UNCHECKED_HEAD "$branch moved past the checked ${checked:0:9} during the check: land again"
[[ $(tip "$base") == "$base_tip" ]] ||
  die UNCHECKED_HEAD "$base moved past ${base_tip:0:9} during the check, so the checked commit isn't what would land: land again"
[[ -z $(git -C "$wt" status --porcelain) ]] ||
  die DIRTY "the check left changes in $wt, which the commit lacks: commit or remove them, then land again"

# ---- 4. Push the branch (the project's pre-push hook is its gate there) ----

push_flags=()
((rebase == 0)) || push_flags=("--force-with-lease=refs/heads/$branch:$remote_branch")
git -C "$wt" push -q "${push_flags[@]}" "$remote" "$checked:refs/heads/$branch" ||
  die PUSH_FAILED "the push of $branch failed: read its output above, fix in $wt, then land again"

# ---- 5. Open the PR, or reuse the open one, its body closing each --closes issue ----

# The body given, with a `Closes #n` line for each --closes issue it doesn't close already.
with_closes() {
  local body=$1 n
  for n in "${closes[@]}"; do
    grep -qiE "(close[sd]?|fix(e[sd])?|resolve[sd]?) #$n\b" <<<"$body" || body+=$'\n\n'"Closes #$n"
  done
  printf '%s' "$body"
}
found=$(gh pr list --repo "$repo" --head "$branch" --base "$base" --state all --limit 1 \
  --json number,state,url --jq '.[] | "\(.number) \(.state) \(.url)"') ||
  die GH_FAILED "gh pr list --repo $repo failed"
read -r pr pr_state pr_url <<<"$found" || true
if [[ ${pr_state:-} == CLOSED ]]; then
  die PR_CLOSED "PR #$pr ($pr_url) was closed without merging: reopen it (gh pr reopen $pr --repo $repo) if it should land, then land again"
fi
if [[ ${pr_state:-} != OPEN ]]; then
  [[ -n $title && -n $body_file ]] || die USAGE "opening $branch's PR needs --title and --body-file"
  pr_url=$(gh pr create --repo "$repo" --head "$branch" --base "$base" --title "$title" \
    --body "$(with_closes "$(cat "$body_file")")" | grep -m1 -oE 'https://[^ ]+') ||
    die GH_FAILED "gh pr create failed"
  pr=${pr_url##*/}
  say "opened PR #$pr $pr_url"
else
  say "reusing open PR #$pr $pr_url"
  if ((${#closes[@]} > 0)); then
    old=$(gh pr view "$pr" --repo "$repo" --json body --jq .body) || die GH_FAILED "gh pr view $pr failed"
    new=$(with_closes "$old")
    if [[ $new != "$old" ]]; then
      gh pr edit "$pr" --repo "$repo" --body "$new" >/dev/null ||
        die GH_FAILED "adding the --closes lines to PR #$pr's body failed: nothing landed"
      say "added the missing --closes lines to PR #$pr's body"
    fi
  fi
fi

# ---- 6. Wait for the PR's CI on the pinned commit ----

# Every check on the pinned commit, one `<bucket>\t<name>` line each, the bucket pass, fail or
# pending: GitHub's check runs (the latest of each name) and commit statuses (the latest of each
# context). Not only the required ones: a repository without branch protection requires none.
ci_checks() {
  gh api --paginate "repos/$repo/commits/$checked/check-runs?per_page=100" --jq '.check_runs[] |
    (if .status != "completed" then "pending"
     elif (.conclusion | IN("success", "neutral", "skipped")) then "pass" else "fail" end)
    + "\t" + .name' &&
    gh api --paginate "repos/$repo/commits/$checked/status?per_page=100" --jq '.statuses[] |
      ({success: "pass", pending: "pending"}[.state] // "fail") + "\t" + .context'
}
# The names in bucket $1 of $checks, comma-separated.
ci_named() { awk -F '\t' -v b="$1" '$1 == b { printf "%s%s", sep, $2; sep = ", " }' <<<"$checks"; }

if ((ci)); then
  # Checks appear a few seconds after the push: none after this long means the repository has no CI.
  ci_appear=$((ci_timeout < 120 ? ci_timeout : 120)) ci_poll=15 waited=0
  say "waiting up to ${ci_timeout}s for PR #$pr's checks on ${checked:0:9}"
  while :; do
    checks=$(ci_checks) || die GH_FAILED "reading the checks on ${checked:0:9} failed: nothing landed, land again"
    if [[ -n $(ci_named fail) ]]; then
      die CI_FAILED "PR #$pr's check failed on ${checked:0:9}: $(ci_named fail). Nothing landed: fix it in $wt, then land again"
    elif [[ -z $checks ]] && ((waited >= ci_appear)); then
      die NO_CHECKS "no check ran on ${checked:0:9} within ${waited}s of the push. Nothing landed: land again once PR #$pr's CI has started, or pass --no-ci if $repo has no CI"
    elif [[ -n $checks && -z $(ci_named pending) ]]; then
      say "PR #$pr's checks passed on ${checked:0:9}: $(ci_named pass)"
      break
    elif ((waited >= ci_timeout)); then
      die CI_TIMEOUT "PR #$pr's checks were still pending on ${checked:0:9} after ${ci_timeout}s: $(ci_named pending). Nothing landed: land again once they finish, or raise --ci-timeout"
    fi
    sleep "$ci_poll"
    waited=$((waited + ci_poll))
  done
fi

# ---- 7. Publish the checked commit on the remote base, leased on the tip fetched ----

[[ $(tip "$base") == "$base_tip" ]] ||
  die TARGET_MOVED "$base moved past ${base_tip:0:9} after the check; nothing landed. Land again: it brings the new tip in and checks again"
# PR_CLOSED: read last, just before the push. A PR closed during the push itself still lands.
state=$(gh pr view "$pr" --repo "$repo" --json state --jq .state) || die GH_FAILED "gh pr view $pr failed"
[[ $state == OPEN ]] ||
  die PR_CLOSED "PR #$pr is $state, closed while $branch was checked and pushed: reopen it (gh pr reopen $pr --repo $repo) if it should land, then land again"
git -C "$main" push -q "--force-with-lease=refs/heads/$base:$remote_tip" "$remote" "$checked:refs/heads/$base" ||
  die BASE_PUSH_FAILED "pushing ${checked:0:9} to $remote/$base failed ($remote moved past ${remote_tip:0:9}, or the hook refused); nothing landed: fetch, then land again"
say "pushed ${checked:0:9} to $remote/$base"

# ---- 8. Close the issues GitHub won't ----

if [[ $base != "$default" ]]; then
  for n in "${closes[@]}"; do
    if ! issue_state=$(gh issue view "$n" --repo "$repo" --json state --jq .state); then
      warn "reading #$n failed: close it by hand if it's open"
    elif [[ $issue_state != OPEN ]]; then
      say "#$n was already $issue_state"
    elif gh issue close "$n" --repo "$repo" --comment "Landed in $base by $pr_url." >/dev/null; then
      say "closed #$n (GitHub closes issues only from PRs into $default)"
    else
      warn "closing #$n failed: close it by hand"
    fi
  done
fi

# ---- 9. Bring the base's checkout up to the landed commit ----

if [[ -n $base_wt ]]; then
  git -C "$base_wt" merge -q --ff-only "$checked" ||
    die LOCAL_SYNC_FAILED "${checked:0:9} landed on $remote/$base (PR $pr_url), but git merge --ff-only refused in $base_wt (uncommitted files in its way, or $base moved). Kept $wt and $branch: fast-forward $base_wt by hand, then remove them"
  if [[ -n $after_land ]]; then
    say "after land: $after_land"
    (cd "$base_wt" && bash -c "$after_land") || warn "the --after-land command failed in $base_wt: run it by hand"
  fi
else
  git -C "$main" update-ref "refs/heads/$base" "$checked" "$base_tip" ||
    die LOCAL_SYNC_FAILED "${checked:0:9} landed on $remote/$base (PR $pr_url), but $base moved locally. Kept $wt and $branch: bring $base up to it by hand, then remove them"
  [[ -z $after_land ]] || warn "$base has no checkout, so --after-land didn't run"
fi

# ---- 10. Clean up, keeping work newer than the landed commit: a failure here warns ----

moved() { [[ $(tip "$branch") != "$checked" ]]; }
moved_warning="$branch moved past the landed ${checked:0:9}: kept $wt and $branch with the newer work; land it again or remove them"
remove=1
if moved; then
  remove=0
  warn "$moved_warning"
elif [[ -n $before_cleanup ]]; then
  say "before cleanup: $before_cleanup"
  (cd "$wt" && bash -c "$before_cleanup") || {
    remove=0
    warn "the --before-cleanup command failed in $wt: kept it and $branch; remove them by hand"
  }
  # A worker may commit while the hook runs.
  if ((remove)) && moved; then
    remove=0
    warn "$moved_warning"
  fi
fi
if ((remove)); then
  git -C "$main" worktree unlock "$wt" 2>/dev/null || true
  if git -C "$main" worktree remove "$wt"; then
    git -C "$main" update-ref -d "refs/heads/$branch" "$checked" ||
      warn "deleting branch $branch failed (it moved past ${checked:0:9}?)"
  else
    warn "removing $wt failed: kept it and $branch; remove them by hand"
  fi
fi
git -C "$main" push -q "--force-with-lease=refs/heads/$branch:$checked" "$remote" ":refs/heads/$branch" ||
  warn "deleting $remote/$branch failed (it moved past ${checked:0:9}, or is gone)"

echo "landed branch=$branch base=$base commit=$checked pr=$pr_url"
