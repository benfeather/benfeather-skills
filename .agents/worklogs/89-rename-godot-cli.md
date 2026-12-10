# #89 Rename godot-dev to godot-cli

Worktree `.agents/worktrees/89-rename-godot-cli`, branch `89-rename-godot-cli`, from master 34dba8a.
`89-rename.sh` does the mechanical rename and is rerunnable from the worktree root (GNU sed).

## Renamed

- Package and command `godot-dev` → `godot-cli`; `@benfeather/godot-dev` → `@benfeather/godot-cli` in engine-runtime's protocol upgrade advice
- `GODOT_DEV_*` → `GODOT_CLI_*` (none of them is read by engine-runtime, so none becomes `ENGINE_RUNTIME_*`)
- `godot-dev.json` → `godot-cli.json`, `.tmp/godot-dev` → `.tmp/godot-cli`, cache and state folders
- GDScript `GodotDev*` → `GodotCli*`, `godot_dev_*` → `godot_cli_*` (the MCP add-on `addons/godot_cli_mcp`, the editor's MCP tool names, `godot_dev_mcp_extension.gd` → `godot_cli_mcp_extension.gd`)

## Decisions

- engine-runtime's and blender-cli's tests keep 4 `godot-dev` sample strings (memory.test.ts:72, memory-floor.test.ts:27, limits.test.ts:12,15): #103 owns those tests while it runs. They are sample inputs; the tests pass either way.
- godot-cli's shell guard and README named `blender-dev`, stale since #85: now `blender-cli`.
- hook-commands test's Dotfiles path `bun tools/godot-dev/src/cli.ts` → `bun packages/godot-cli/src/cli.ts`.
- The MCP extension bundle's VERSION goes 15 → 16 with its digest recorded in bundle-version.test.ts, as that test's rule requires for any script change.
- `tests/support/fixtures/mcp-extension-unversioned.gd.txt` keeps its frozen `godot-dev` bytes: it is a shipped legacy copy whose hash `legacy-extension-hashes.ts` records, so renaming it breaks the legacy tests. Open question for the orchestrator: after the clean break no legacy (untrailered) copy can sit at `addons/godot_cli_mcp`, so legacy recognition is unreachable; dropping it (and this fixture) would be a behaviour change beyond the rename, left for #93 or a follow-up.
- engine-runtime `jobs.ts`'s `followCopy` suppression was stale (godot-cli calls it since #88): removed, as fallow's stale-suppressions flagged it on this branch.

## Checkpoints

Done: rename committed; fmt, lint, typecheck, python, gdscript (in nix shell gdtoolkit_4) green. Next: godot-cli tests, full gate. Tried and failed: none.
Done: gate run step by step on this machine. fmt, lint, typecheck, python, gdscript (nix shell gdtoolkit_4), skills, release, land-test, hooks, tarball pass; fallow --base merge-base passes on coverage written with --coverage.reportOnFailure. test fails only on memory/display/timing: godot-cli's 11 #103 tests (plus engine/memory.test.ts once of three runs), engine-runtime memory-scope, blender-cli gui-worker and run.test (8 GiB claim on 7 GB), evals settle-files and grade-resume (2 s timeouts, package untouched). Next: none, report. Tried and failed: renaming the legacy MCP fixture (breaks its frozen hash).
