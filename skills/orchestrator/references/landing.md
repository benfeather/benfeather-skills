# Landing a task

Land with [scripts/land.sh](../scripts/land.sh), from any checkout, by the task's branch (T3's name for it):

```sh
land.sh <branch> --into <base> --title <title> --body-file <file> --closes <n> --check '<command>'
```

Title it with the ticket number, since T3's branch name lacks it, and write the body with the `pr` skill.

## What it does

It finds the branch's worktree through `git worktree list`, which lists T3's under `~/.t3/worktrees/`. It brings the base into the branch there (`--rebase` to rebase instead) and pins the commit that comes of it and the base's tip, runs the frozen install of each lockfile the base changed, without lifecycle scripts, runs the check there on that commit, pushes the branch, opens its PR or reuses the open one (adding any missing `Closes #n`), waits for every check on the pinned commit to pass, pushes the pinned commit to the remote base leased on the tip it fetched, fast-forwards the base's checkout to it, closes the issues GitHub leaves open off the default branch, then removes the worktree and the branch, locally and on the remote.

Work a worker commits after the pin is never pushed: during the check it refuses the landing, and after it the worktree and branch are kept.

## Options

- **Check**: the project's check command, run in the worktree with `LAND_BRANCH`, `LAND_BASE` and `LAND_COMMIT` (the pinned commit) set. A check that prints a `Checked: <sha>` line must name the pinned commit. In Dotfiles, the pre-push hook's `nix flake check` is the gate, so omit `--check`.
- **CI**: the PR's CI must pass on the pinned commit, the exact commit that lands: every GitHub check run and commit status on it, required or not. It waits up to `--ci-timeout <seconds>` (1800 by default). Pass `--no-ci` for a repository with no CI on its PRs.
- **Hooks**: `--before-cleanup '<command>'` runs in the worktree before its removal, and `--after-land '<command>'` in the base's checkout after its fast-forward, with `LAND_FROM` set to the base's tip before the landing.
- **Dependencies**: no option. For each `bun.lock`, `bun.lockb`, `package-lock.json` or `pnpm-lock.yaml` that differs from the branch before the base came in (its HEAD, or that HEAD's first parent when it is a merge, so a merge resolved by hand counts), it runs `bun install --frozen-lockfile`, `npm ci` or `pnpm install --frozen-lockfile` in that lockfile's folder, each with `--ignore-scripts`: a lifecycle script such as a hook-installing `prepare` would write into the `.git` every worktree shares before the landing is pushed. A merge installs before its merge commit, from a probe merge it then aborts, so the commit's hooks run on the merged dependencies; a rebase runs no commit hook and installs before the check. A check that needs a build step from `prepare` runs that step itself.
- **Default branch**: landing on `main` or `master` pushes it, so the script refuses without `--allow-default`. Pass it only with the user's explicit consent for that push.
- **Godot**: `merge check` runs the gate, the GUT tests and the scenarios the diff reaches (add `--sweeps`, or `--suite <name>` for a base's always-run set), and keeps their evidence in the main checkout's `.tmp/evidence/`. Stop the worktree's editor before removal, and refresh the base's editor (or import, with none open) after the land:

  ```sh
  land.sh <task-slug> --into <base> … --check 'bunx --no-install godot-cli merge check "$LAND_BRANCH" --into "$LAND_BASE"' \
    --before-cleanup 'bunx --no-install godot-cli editor stop' --after-land 'bunx --no-install godot-cli editor refresh --since "$LAND_FROM" || bunx --no-install godot-cli import'
  ```

## Refusals

Each refusal is a `land: <CODE>: <what to do>` line. Act on it, then run the script again; record a second race of the same landing as a blocker.

- **NO_WORKTREE**: the branch has no checkout, as when T3 cleaned its worktree up before the landing. Check it out in a scratch one (`git worktree add <path> <branch>`), then land again.
- **UNCHECKED_HEAD**: the branch or base moved during the check.
- **TARGET_MOVED**, **BASE_PUSH_FAILED**: the base moved after the check.
- **PR_CLOSED**: someone closed the PR (read just before the base push, so a PR closed during the push itself still lands).
- **MERGE_CONFLICT**: a merge's conflict is left in progress, and the refusal names the install each changed lockfile needs before `git commit`, whose hooks need the merged dependencies.
- **HOOK_FAILED**: a commit hook refused the merge or rebase (undone, with the hook's last lines).
- **INSTALL_FAILED**: a lockfile's frozen install failed, with its last lines. A lockfile out of step with its manifests after the merge needs a fresh install, committed in the worktree.
- **CHECK_FAILED**.
- **CI_FAILED**: a check failed on the pinned commit; it names each one. Fix it in the worktree, then land again.
- **CI_TIMEOUT**: a check was still pending at `--ci-timeout`; it names each one. Land again once they finish.
- **NO_CHECKS**: no check appeared on the pinned commit within two minutes of the push. Land again once the PR's CI has started, or pass `--no-ci` when the repository has none.
- **LOCAL_SYNC_FAILED**: it landed on the remote but the base's checkout couldn't fast-forward. Fix that checkout by hand, then remove the kept worktree; don't rerun.

## Projects that land through a PR

When the project's doc lands work by merging its PR once the PR's own checks and reviews pass, push the branch, open the PR with `pull_request_create`, and wait on it with `watch_pull_request`, never a poll; `unwatch_pull_request` it once it merges or you hand it back.

- Clear its blockers in order: conflicts, review threads, then checks. A conflict or a stale base goes to a fresh worker to rebase on its branch; never force-push a shared branch.
- A flaky check earns one rerun (`ci_rerun`); a failure the diff causes goes to a fresh worker with `ci_logs`' output.
- Review comments, a bot's included, are claims: brief a worker to verify each against the code, fix the real ones and reply to the rest with the disproof. Escalate any on billing, data, auth or security to the user.
- Merge only as the project's doc and the user allow (`pull_request_merge`).
