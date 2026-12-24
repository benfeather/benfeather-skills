# Landing a change

How a ticket's work reaches `master`.

## The gate

`bun run check` is the gate: it runs every check (`package.json` lists them) and a change lands only when it exits 0. When it fails on formatting, `bun run fmt:fix` rewrites the files; rerun the gate after.

Run it in the dev shell, `nix develop --command bun run check`, since outside it gdtoolkit and the engines' programs are missing. Run one gate at a time on a machine, and start it when the one-minute load is under 20 (`uptime`): above that the engine tests' timings fail on any commit (#245). A run can leave stand-in Godots and their bridges behind (#232): stop the ones your run started.

CI is the second gate, with two jobs side by side. `.github/workflows/ci.yml`'s `engine-tests` job runs `bun run check` on Linux for every push to `master` and every PR, inside the flake's dev shell (`flake.nix`), which holds every program the gate and the tests run: Godot, Xvfb, sway, lavapipe, ffmpeg, ImageMagick, gdtoolkit, ruff, basedpyright and shellcheck. There every engine test runs, and fails rather than skips should one of its programs go missing (`GODOT_CLI_ENGINE_TESTS=required`). `land.sh` runs the gate locally, then waits for every job of the PR's CI on the commit it lands and refuses a red one, so a red CI run means something differs between the two machines, not that the local gate can be skipped.

The `selftests` job runs `scripts/selftests.sh`: `godot-cli selftest` and `blender-cli selftest` side by side, each tool's own commands on its real engine, and a missing engine fails it. The local gate leaves them out, though its tests run Blender only as a stand-in, so after a change to blendkit, a check script or a GDScript runner run them yourself (about 30 s): `nix develop --command bun run selftests`. They open no window. The dev shell on Linux leaves Blender out for its size (4 GB), so there: `nix shell --inputs-from . nixpkgs#blender --command nix develop --command bun run selftests`. `GODOT_CLI_GUT=<addons/gut>` adds the GUT checks, which CI runs on the GUT release `ci.yml` pins. CI has no GPU: Godot and Blender's EEVEE draw there with Mesa's software drivers, and only `godot-cli selftest`'s GPU shot skips.

The gate also runs on macOS (Apple silicon), in the same dev shell: `nix develop --command bun run check`. Real Godots draw there with the GPU and no window, so a run never takes the focus. Coverage has one rule on both systems, 100% of every package with no exception for either, so code that only Linux reaches needs a test that stands its programs in (`likeLinux` in `packages/godot-cli/tests/support/fixtures.ts`), and code that only macOS reaches one that sets the platform (`onPlatform`). A test skips on macOS only where the system has nothing to run it on: `/proc`, pid and mount namespaces, systemd scopes, sway.

To run the gate as CI does, on Linux: `nix develop --command scripts/dev-shell-check.sh`, then `GODOT_CLI_ENGINE_TESTS=required nix develop --command bun run check`. The check names any program the shell lacks, and a Bun that differs from `package.json`'s `packageManager`: bump `flake.lock` (`nix flake update`) to match.

## Branches and worktrees

- **One ticket, one branch, one PR to `master`.**
- **Workers** do a ticket in the worktree T3 Code makes for them (`delegate_task` with `isolation: "worktree"`), on the branch T3 names, and commit there. A worker on this machine never pushes; one on another machine pushes its branch, which the orchestrator can't otherwise read. The PR title carries the ticket number: `<summary> (#<n>)`.
- **The orchestrator** pushes the branch, opens its PR to `master`, and merges it once `bun run check` is green on it.
