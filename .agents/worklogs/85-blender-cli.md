# #85 Rename blender-dev to blender-cli

Worktree `.agents/worktrees/85-blender-cli`, branch `85-blender-cli`, from master 63cf51a (v0.2.0).
`85-rename.sh` does the mechanical rename and is rerunnable from the worktree root.

## Renamed

- `@benfeather/blender-dev` → `@benfeather/blender-cli`; command `blender-dev` → `blender-cli`; `packages/blender-dev` → `packages/blender-cli` (git mv)
- `BLENDER_DEV_MEMORY_GB` → `BLENDER_CLI_MEMORY_GB`, `BLENDER_DEV_GUI_MEMORY_GB` → `BLENDER_CLI_GUI_MEMORY_GB`, `BLENDER_DEV_MEMORY_FLOOR_GB` → `BLENDER_CLI_MEMORY_FLOOR_GB`, `BLENDER_DEV_LIVE` → `BLENDER_CLI_LIVE`
- `GODOT_DEV_SLOT_WAIT` → `ENGINE_RUNTIME_SLOT_WAIT`, `GODOT_DEV_JOB_DIR` → `ENGINE_RUNTIME_JOB_DIR`, `GODOT_DEV_JOB_MARKER` → `ENGINE_RUNTIME_JOB_MARKER`
- `.tmp/blender-dev` → `.tmp/blender-cli`, `$XDG_CACHE_HOME/blender-dev` → `blender-cli`, systemd scope names `blender-dev-*` → `blender-cli-*`

## Decisions

- `GODOT_DEV_MEMORY_FLOOR_GB` is godot-only: engine-runtime never reads it; it appeared only as a sample `setting` label in `tests/memory-room.test.ts` and `tests/wait-description.test.ts`, the name a tool passes in. Those labels now use `BLENDER_CLI_MEMORY_FLOOR_GB`, a setting this workspace has. godot-dev's own variable becomes `GODOT_CLI_*` in its own ticket (M3).
- `godot-dev` the tool keeps its name here (comments, `godot-dev.json` in a test, and `@benfeather/godot-dev` in protocol.ts's upgrade advice): its rename to godot-cli is M3's.
- Tried moving `markerVariable` to job-link.ts so git.ts's cleanEnv names it rather than a copied literal; job-worker.ts then had 11 imports (oxlint max-dependencies). Reverted: git.ts keeps the literal, renamed, as on the base.
- Dropped jobs.ts's "The name predates blender-dev" note: the variable now has engine-runtime's own name.

## Checkpoints

Done: rename committed (lint, typecheck, python green). Next: package tests, tarball, fmt:fix, full gate. Tried and failed: markerVariable move (max-dependencies).
Done: fmt:fix (no changes) and bun run check exit 0 on 6e743ae; engine-runtime and blender-cli at 100% on every measure; tarball packs @benfeather/blender-cli and its test passes. Next: none, report. Tried and failed: none further.
