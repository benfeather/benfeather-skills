#!/usr/bin/env bash
# Runs godot-cli's and blender-cli's selftests side by side, each tool against its real engine, and
# fails when either fails or its engine is missing. CI's selftests job runs it; `bun run selftests`
# runs it by hand, in the dev shell (on Linux with a Blender on PATH, which that shell leaves out).
# GODOT_CLI_GUT, an addons/gut folder, adds the GUT checks.
set -euo pipefail

cd "$(dirname "$0")/.."

# Blender draws the sheets with EEVEE. Nix's Blender finds a GPU's drivers in NixOS's
# /run/opengl-driver alone, so elsewhere (CI's runner) it draws in software with the dev shell's
# Mesa: one package holds its driver files, and the shell names the Vulkan one.
mesa_env=()
if [[ -n ${GODOT_CLI_VULKAN_SOFTWARE:-} && ! -e /run/opengl-driver ]]; then
  mesa=${GODOT_CLI_VULKAN_SOFTWARE%/share/vulkan/*}
  mesa_env=(
    "__EGL_VENDOR_LIBRARY_FILENAMES=$mesa/share/glvnd/egl_vendor.d/50_mesa.json"
    "LIBGL_DRIVERS_PATH=$mesa/lib/dri"
    "LIBGL_ALWAYS_SOFTWARE=1"
    "VK_DRIVER_FILES=$GODOT_CLI_VULKAN_SOFTWARE"
  )
fi

# On a small machine (CI's runner) one tool's engine may hold the memory the other's waits for until
# its whole selftest ends, longer than a launch waits by default.
export ENGINE_RUNTIME_SLOT_WAIT=${ENGINE_RUNTIME_SLOT_WAIT:-600}

logs=$(mktemp -d)
trap 'rm -rf "$logs"' EXIT

bun packages/godot-cli/src/cli.ts selftest >"$logs/godot-cli" 2>&1 &
godot=$!
env ${mesa_env[@]+"${mesa_env[@]}"} bun packages/blender-cli/src/cli.ts selftest >"$logs/blender-cli" 2>&1 &
blender=$!

failed=()
wait "$godot" || failed+=(godot-cli)
wait "$blender" || failed+=(blender-cli)

for tool in godot-cli blender-cli; do
  printf '== %s selftest\n' "$tool"
  cat "$logs/$tool"
done
if ((${#failed[@]} > 0)); then
  echo "selftests: failed: ${failed[*]}" >&2
  exit 1
fi
echo "selftests: godot-cli and blender-cli passed"
