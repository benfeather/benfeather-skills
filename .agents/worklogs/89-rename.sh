#!/usr/bin/env bash
# Renames godot-dev to godot-cli in its own code and the gate (#89), as 85-rename.sh did for blender-cli.
# Rerunnable from the worktree root; each substitution is idempotent. GNU sed (85-rename.sh's `sed -i ''` is BSD).
# engine-runtime's and blender-cli's tests stay as they are: #103 owns them while it runs.
set -euo pipefail
old=packages/godot-cli/gd/mcp_extension/godot_dev_mcp_extension.gd
if [[ -f $old ]]; then git mv "$old" packages/godot-cli/gd/mcp_extension/godot_cli_mcp_extension.gd; fi
mapfile -t files < <(git grep -l -I -E '[Gg]odot[-_]dev|GODOT_DEV|GodotDev|godotDev' -- \
  packages scripts .github README.md package.json .fallowrc.json .oxlintrc.json bun.lock \
  ':!packages/engine-runtime/tests' ':!packages/blender-cli/tests')
if ((${#files[@]} == 0)); then exit 0; fi
sed -i -E \
  -e 's/godot-dev/godot-cli/g' \
  -e 's/Godot-dev/Godot-cli/g' \
  -e 's/godot_dev/godot_cli/g' \
  -e 's/GODOT_DEV/GODOT_CLI/g' \
  -e 's/GodotDev/GodotCli/g' \
  -e 's/godotDev/godotCli/g' \
  "${files[@]}"
