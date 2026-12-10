# 88-move-godot worklog

- Filter: Dotfiles master still at 451edade (#87's commit), so #87's sweep stands. Fresh `git clone --no-local ~/Dotfiles` in /tmp/88-filter/repo, `uvx git-filter-repo --path tools/godot-dev/ --path-rename tools/godot-dev/:packages/godot-cli/ --replace-text /tmp/87-sweep/replacements.txt --replace-message /tmp/87-sweep/replacements.txt` (621 commits, head 8723785). Sweep rerun on it: the same 2324 hits and match set as #87's accepted rerun (sweep2.txt).

Done: filtered history merged (1410b3f). Next: fit packages/godot-cli to engine-runtime and the gate. Tried and failed: none.

- Decision: package keeps the name `godot-dev` (as #65 kept `blender-dev`), private; folder `packages/godot-cli`. engine-runtime is a runtime dependency: the package runs from src/ until #91 builds it.
- Decision: `engine.slots` leaves godot-dev.json's schema (project.schema.json regenerated from it); the pool is `repositoryPool(ws)`, sized by the machine config. A profile still setting it is told `engine.slots is slots in the engine-runtime config, or ENGINE_RUNTIME_SLOTS` (warning, or PROJECT_CONFIG_INVALID under strict), from engine-runtime's `limitSetting`, now exported from its entry.
- Decision: GODOT_DEV_SLOTS/_GPU_SLOTS/_MEMORY_BUDGET_GB/_SLOT_WAIT/*JOB_DIR/*JOB_MARKER renamed to ENGINE_RUNTIME*\*, GODOT_DEV_SLOTS_DIR to ENGINE_RUNTIME_STATE_DIR, DEV_RUNTIME_ADMISSION to ENGINE_RUNTIME_ADMISSION. godot-dev's own GODOT_DEV*\* (MEMORY_GB, MEMORY_FLOOR_GB, JOB, VULKAN_*, ...) kept for #89.
- Decision: Linux-only tests skip through `onLinux(available, needs)` in tests/support/fixtures.ts (a Vitest auto fixture calling `skip(cond, note)`), note `needs <X>; CI's engine-tests job runs it`. The job name `engine-tests` is #90's to create. Notes show with `--reporter=verbose`; the default reporter shows only counts. Tool-only skips (magick, lfs, python3, root) unchanged.
- Decision: GDScript gate is packages/godot-cli/scripts/check-gdscript.sh (gdformat --check gd, gdlint gd, gdlintrc copied from Dotfiles' root, as Dotfiles' flake check ran). Missing tool message names `nix shell nixpkgs#gdtoolkit_4 --command bun run check` (no flake here until #90, which may switch it to `nix develop`). CI installs gdtoolkit@4.5.0 with uv (nixpkgs' gdtoolkit_4 is 4.5.0).
- Decision: skills/godot left naming GODOT_DEV_GPU_SLOTS: it describes the installed godot-dev, still Dotfiles' build until #91 publishes this one.
- Pay-down (#93), each to list in the PR body and on #93:
  - Coverage floors (packages/godot-cli/vitest.config.ts, via vitest-setup's new `floors`): statements 80, branches 75, functions 82, lines 81 (macOS: 80.64/75.39/82.61/81.43).
  - oxlint override for packages/godot-cli/** (.oxlintrc.json): jsdoc/require-param (1257 hits), jsdoc/require-returns (1189), typescript/no-unsafe-type-assertion (275), node/no-process-env (259), import/no-unassigned-import (122), eslint/no-await-in-loop (81), eslint/no-shadow (22), oxc/no-map-spread (11). All but the jsdoc pair were off in Dotfiles, which ran no jsdoc plugin.
  - fallow thresholdOverrides maxCrap 91 for 35 godot-cli src files (61 functions, CRAP up to 90, all Linux-only or child-process code at 0% on macOS).
  - Suppressions added: 5 eslint/no-console (claim.ts, command.ts, config.ts, selftest.ts x2), unicorn/prefer-type-error (workers/mcp.ts), eslint/no-underscore-dangle (core/editors.ts).
  - fallow ignoreDependencies @npgamedev/godot-mcp-server (resolved by path at runtime); ignoreBinaries nix, unshare.

Done: engine-runtime fit, Linux skips, lint/fallow/coverage fit, GDScript gate, docs. Next: fmt:fix, full gate under `nix shell nixpkgs#gdtoolkit_4`, privacy sweep of master..HEAD, comment on #93. Tried and failed: `git checkout -- packages/godot-cli/tests` to redo a codemod reverted earlier test edits; redone from /tmp/88-filter/redo-tests.py.

- Fix: tests/setup/gate-tools.test.ts assumed no gdtoolkit on the machine's PATH; its fixture now strips gdtoolkit's folders, so it holds in CI (which installs gdtoolkit) and under `nix shell`.
- Gate: `nix shell nixpkgs#gdtoolkit_4 --command bun run check` exit 0 (a337b6e). Without gdtoolkit on PATH, `bun run check` stops at `gdscript` naming gdformat and gdlint, by design.
- History: `git log -- packages/godot-cli` shows 576 commits; `--follow` on src/core/claim.ts reaches Dotfiles' history.
- Privacy: 87-privacy-sweep.sh over master..HEAD: every match text is in the accepted set of #87's rerun on the filtered clone; this branch's own commits (1410b3f..HEAD) add only accepted kinds (the repo/package name, "Ben Feather" in existing README/package text, "Dotfiles", Ben's identity, loopback addresses, `token:` fields, example.test).
- Posted the pay-down list on #93 (issuecomment-7476880914).

Done: #88's criteria; gate green. Next: orchestrator pushes, opens the PR (body lists the pay-down above), #90 adds CI's `engine-tests` job. Tried and failed: none further.

## PR #101's red CI (run 47788181885)

- Cause: CI's ubuntu-latest has no ImageMagick 7 `magick` (IM6's `convert` only), so the magick-gated tests (tests/image/measure.test.ts and kin) skip and src/image/crop.ts (handler 72, writeTiles 56, crop 42) and src/image/numbers.ts (handler 20) score CRAP at 0% coverage. macOS and this Linux machine have `magick`, so the earlier gate never saw it. Not a macOS/Linux split: the Linux-only engine tests skip in CI too (162 skipped) and the existing maxCrap 91 entry already covers them.
- Loop: `.agents/worklogs/88-ci-fallow.sh` hides `magick` from PATH, runs godot-cli's suite keeping coverage on failure, merges coverage and audits against `git merge-base HEAD origin/master`. Hidden: CI's exact 10 findings, fallow FAIL; `--with-magick`: fallow pass. Only the 6 test-file findings remain (warn only).
- Fix: second fallow thresholdOverrides entry, maxCrap 73 for those two files (72 still breaches: the bound is exclusive). Appended to #93's comment (issuecomment-7476880914).
- Gate note: `bun run fallow` locally audits against the branch's upstream (origin/88-move-godot), so once pushed it checks 0 files; pass `--base` to audit like CI.
- Machine: this machine has 7 GB RAM. Base master e2f48c4 fails engine-runtime memory-scope, evals settle-files, blender-cli gui-worker and run here. godot-cli fails 11 memory- or display-bound tests here (engine-claims, memory-claims, editor x3, gut-shards x5, scenarios pool), none in CI. So `bun run test` cannot pass on this machine.

Done: CI's fallow failure fixed (bf7d14d); fmt, lint, typecheck, gdscript, fallow (CI base, magick hidden), skills, release, land-test, tarball all exit 0. Next: orchestrator pushes and reruns CI. Tried and failed: maxCrap 72 (inclusive breach).
