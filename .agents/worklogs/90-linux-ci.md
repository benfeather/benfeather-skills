# #90 Linux engine tests in CI

## Decisions

- One CI job, id `engine-tests` (the id `tests/support/fixtures.ts`' `linuxJob` already names in every Linux skip note), replaces `check`: it runs the whole gate in the dev shell, so fallow's CRAP gate reads coverage that includes the Linux-only tests. Two jobs would run the suite twice. master has no branch protection or rulesets (checked with `gh api`), and land.sh waits on every check run by state, not by name, so dropping the `check` name breaks nothing.
- nixpkgs pinned to nixos-unstable f13cc22 (2026-12-06): its bun is 1.4.4 (= packageManager), ruff 0.17.4, basedpyright 1.40.2, uv 0.13.10, gdtoolkit 4.5.0, the versions the old CI pinned. setup-bun and setup-uv go: the shell is the single source.
- `scripts/dev-shell-check.sh` runs first in CI: names any missing program, a bun that differs from packageManager, missing lavapipe ICD or font, and a missing network namespace.
- `GODOT_DEV_ENGINE_TESTS=required` set on the job, not in the shell, so a local machine without namespaces still enters it.
- `GODOT_DEV_VULKAN_SOFTWARE` (lavapipe) and `CONTACT_SHEET_FONT` (DejaVu) set in the shell.
- No Nix cache action yet: the shell's closure is 2.6 GiB, all on cache.nixos.org. Add nix-community/cache-nix-action only if the PR run shows the fetch dominates.
- No `.envrc`: it would put the Linux-sized shell on Ben's Mac by default.
- Ubuntu's AppArmor sysctl step (`kernel.apparmor_restrict_unprivileged_userns=0`) before the gate.

## Seams

- #89 renames `GODOT_DEV_ENGINE_TESTS` and `GODOT_DEV_VULKAN_SOFTWARE` to `GODOT_CLI_*`. Whoever lands second renames them in `flake.nix`, `.github/workflows/ci.yml`, `scripts/dev-shell-check.sh` and `docs/agents/landing.md`, or the engine tests skip quietly in CI.
- Not touched (in #89's rename zone): comments in `wayland.test.ts`, `gdscript.test.ts`, `clip-samples-engine.test.ts`, `fixtures.ts` that still say "the toolset's check in nix flake check" (Dotfiles); they should say CI's engine-tests job.
- #93 can now drop `.fallowrc.json`'s CRAP-91 and CRAP-73 allowances once the PR's CI shows the coverage.

## Checkpoints

### 1

Done: flake.nix + flake.lock (nixos-unstable f13cc22), scripts/dev-shell-check.sh, ci.yml's engine-tests job (replaces check), landing.md's CI section. Local evidence in the dev shell on NixOS (7 GB):

- `nix develop --command scripts/dev-shell-check.sh`: 19 programs present, exit 0; outside the shell it names the 7 missing programs and both unset files, exit 1.
- `GODOT_DEV_ENGINE_TESTS=required nix develop --command bun --bun vitest run tests/engine/wayland.test.ts tests/mcp-extension/gdscript.test.ts tests/engine/visuals.test.ts` (godot-cli): 16 passed; the same two guard files outside the shell: 2 failed (the required guards), 2 skipped.
- Full gate in the shell: fmt, lint, typecheck, python, gdscript pass. test: godot-cli 1323 passed, 1 skipped, 11 failed (memory-pool 3.74 GB: engine-claims, video, gut-shards ×5, scenarios; editor ×3 display/time); #89's run outside the shell on its branch skipped 30. engine-runtime memory-scope and evals settle-files fail outside the shell too (base/machine). blender-cli gui-worker hung under load in the gate; alone in the shell it passes 7/7. After test: fallow (--base merge-base, #107) clean, skills, release, land-test, hooks, tarball pass.
  Next: the orchestrator pushes; the PR's engine-tests run is the judge (first run also says whether a Nix cache is worth adding).
  Tried and failed: none.

### 2

Attempt 2 on CI run 48658928489 (blender-cli 99.83%, cli.ts:117): dispatch's dead `default` arm removed; dispatch is now an if-chain (help, doctor, then run | check), verdict green locally.

- Cause: the default arm never runs. Local and master-CI runs read 100% only because `tests/hook-parent.test.ts`'s child (`blender-cli run`, cancelled mid-run when its parent is killed) writes JSC block coverage that marks the whole switch hit, cli.ts:115 and :117 included; `projectCoverage` adds those hits to the workers' entry. In CI's Nix-shell job that child's false hit didn't land, so the honest 0 showed. Repro: `bun --bun vitest run --coverage --exclude tests/hook-parent.test.ts` in packages/blender-cli gave CI's exact 99.83%, cli.ts:117. Probes: `.agents/worklogs/90-probe-child117.ts` (one child coverage folder's entries near the switch), `90-probe-coverage117.py` (coverage-final.json entries at the line).
- Not settled: why CI's run lost that child's hit (child not writing coverage at exit, or JSC reporting the block differently on that machine). It no longer matters: nothing depends on it.
- Decision: an if-chain, not a switch without default: type-aware `consistent-return` rejects the latter. Exhaustiveness holds: deleting the doctor line fails typecheck at `runRequest` (TS2345).
- Checks: `nix develop --command bun run --filter @benfeather/blender-cli test`: 153 passed, 1 skipped, 100% on all four. Without hook-parent: 100%. blender-cli typecheck, oxlint, oxfmt: pass. Full gate and fallow not run (memory-bound machine; #108); CI judges.
  Next: the orchestrator pushes; PR #117's CI is the judge.
  Tried and failed: a switch with no default (consistent-return lint error).
