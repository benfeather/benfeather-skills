#!/usr/bin/env bash
# Renames blender-dev to blender-cli and engine-runtime's shared GODOT_DEV_* variables (#85).
# Rerunnable: run from the worktree root; each substitution is idempotent.
set -euo pipefail
if [[ -d packages/blender-dev ]]; then git mv packages/blender-dev packages/blender-cli; fi
mapfile -t files < <(git grep -l -I -E 'BLENDER_DEV_|GODOT_DEV_|[Bb]lender[-_]dev|blenderDev' -- packages scripts .github README.md package.json .fallowrc.json bun.lock)
if ((${#files[@]} == 0)); then exit 0; fi
sed -i '' -E \
  -e 's/BLENDER_DEV_/BLENDER_CLI_/g' \
  -e 's/GODOT_DEV_SLOT_WAIT/ENGINE_RUNTIME_SLOT_WAIT/g' \
  -e 's/GODOT_DEV_JOB_DIR/ENGINE_RUNTIME_JOB_DIR/g' \
  -e 's/GODOT_DEV_JOB_MARKER/ENGINE_RUNTIME_JOB_MARKER/g' \
  -e 's/GODOT_DEV_MEMORY_FLOOR_GB/BLENDER_CLI_MEMORY_FLOOR_GB/g' \
  -e 's/blender-dev/blender-cli/g' \
  -e 's/Blender-dev/Blender-cli/g' \
  -e 's/blenderDev/blenderCli/g' \
  -e 's/blender_dev/blender_cli/g' \
  "${files[@]}"
