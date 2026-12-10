# Landing a change

How a ticket's work reaches `master`.

## The gate

`bun run check` is the gate: it runs every check (`package.json` lists them) and a change lands only when it exits 0. When it fails on formatting, `bun run fmt:fix` rewrites the files; rerun the gate after.

CI is the second gate: `.github/workflows/ci.yml`'s `engine-tests` job runs `bun run check` on Linux for every push to `master` and every PR, inside the flake's dev shell (`flake.nix`), which holds every program the gate and the tests run: Godot, Xvfb, sway, lavapipe, ffmpeg, ImageMagick, gdtoolkit, ruff and basedpyright. There the engine tests that skip on macOS run, fail rather than skip should one of their programs go missing (`GODOT_CLI_ENGINE_TESTS=required`), and count towards coverage. `land.sh` runs the gate locally, then waits for the PR's CI on the commit it lands and refuses a red one, so a red CI run means something differs between the two machines, not that the local gate can be skipped.

To run the gate as CI does, on Linux: `nix develop --command scripts/dev-shell-check.sh`, then `GODOT_CLI_ENGINE_TESTS=required nix develop --command bun run check`. The check names any program the shell lacks, and a Bun that differs from `package.json`'s `packageManager`: bump `flake.lock` (`nix flake update`) to match.

## Branches and worktrees

- **One ticket, one branch, one PR to `master`.**
- **Workers** do a ticket in the worktree T3 Code makes for them (`delegate_task` with `isolation: "worktree"`), on the branch T3 names, commit there, and never push. The PR title carries the ticket number: `<summary> (#<n>)`.
- **The orchestrator** pushes the branch, opens its PR to `master`, and merges it once `bun run check` is green on it.
