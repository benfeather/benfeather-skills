# Landing a task

Land one task at a time with [scripts/land.sh](../scripts/land.sh), from any checkout, by the task's branch (T3's name for it):

```sh
land.sh <branch> --into <base> --title <title> --body-file <file> --closes <n> --check '<command>'
```

Its header says what it does, in order. It lands the exact commit its check and the PR's CI judged, so work a worker commits after that pin is never pushed. A refusal is a `land: <CODE>: <what to do>` line that changed nothing past the step it names: act on it, then run the script again.

- **Title** it with the ticket number, which T3's branch name lacks, and write the body with the `pr` skill.
- **Check**: the project's gate, as its doc runs it, in the worktree with `LAND_BRANCH`, `LAND_BASE` and `LAND_COMMIT` set. A project with a dev shell runs it inside (`--check 'nix develop --command <gate>'`): outside, tools are missing and the gate fails for that alone. In Dotfiles the pre-push hook's `nix flake check` is the gate, so omit `--check`.
- **Dependencies**: it runs the frozen install of each lockfile the base changed, without lifecycle scripts, so a check that needs a build step from `prepare` runs that step itself.
- **CI**: every check on the pinned commit must pass, required or not, within `--ci-timeout <seconds>` (1800 by default). Pass `--no-ci` for a repository with no CI on its PRs.
- **Default branch**: landing on `main` or `master` pushes it, so the script refuses without `--allow-default`. Pass it only with the user's consent for that push.
- **Hooks**: `--before-cleanup '<command>'` runs in the worktree before its removal, and `--after-land '<command>'` in the base's checkout after its fast-forward, with `LAND_FROM` set to the base's tip before the landing.
- **Godot**: `merge check` runs the gate, the GUT tests and the scenarios the diff reaches (add `--sweeps`, or `--suite <name>` for a base's always-run set), and keeps their evidence in the main checkout's `.tmp/evidence/`. Stop the worktree's editor before removal, and refresh the base's editor (or import, with none open) after the land:

  ```sh
  land.sh <branch> --into <base> … --check 'bunx --no-install godot-cli merge check "$LAND_BRANCH" --into "$LAND_BASE"' \
    --before-cleanup 'bunx --no-install godot-cli editor stop' --after-land 'bunx --no-install godot-cli editor refresh --since "$LAND_FROM" || bunx --no-install godot-cli import'
  ```

## When a landing fails

- **The gate fails in tests the diff doesn't reach**: read `uptime`. Above the project's load ceiling (without one, the core count), timing tests fail on any commit, and the failure says nothing about the task. Wait for the one-minute load to fall under it, land again, and start every later landing of the run behind the same wait.
- **After a gate run**, the worker's or the landing's: it can leave processes behind (an engine, a stand-in, a server), and a removed worktree's keep running. Stop the ones whose command line names that worktree, and the processes those started, by pid.
- **NO_WORKTREE**: T3 removed the branch's worktree before the landing. Check it out in a scratch one (`git worktree add <path> <branch>`), then land again.
- **CI fails on a commit the local gate passed**: something differs between the machines. Fix it in the task's worktree, then land again.
- **LOCAL_SYNC_FAILED**: it landed on the remote, so don't rerun: fix the base's checkout by hand, then remove the kept worktree.
- **The same race twice** (the branch or the base moved during or after the check): record it as a blocker.

## Projects that land through a PR

When the project's doc lands work by merging its PR once the PR's own checks and reviews pass, push the branch, open the PR with `pull_request_create`, and wait on it with `watch_pull_request`; `unwatch_pull_request` it once it merges or you hand it back.

- Clear its blockers in order: conflicts, review threads, then checks. A conflict or a stale base goes to a fresh worker to rebase on its branch: a force-push to a shared branch discards what others pushed.
- A flaky check earns one rerun (`ci_rerun`); a failure the diff causes goes to a fresh worker with `ci_logs`' output.
- Review comments, a bot's included, are claims: brief a worker to verify each against the code, fix the real ones and reply to the rest with the disproof. Escalate any on billing, data, auth or security to the user.
- Merge only as the project's doc and the user allow (`pull_request_merge`).
