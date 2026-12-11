#!/usr/bin/env bash
# Runs #93's two CI-failing test files as CI's runner would: no sound server or ALSA card, and no
# NVIDIA Vulkan driver. Run from the repository root.
set -euo pipefail
alsa=$(mktemp)
trap 'rm -f "$alsa"' EXIT
cd packages/godot-cli
PULSE_SERVER=unix:/nonexistent ALSA_CONFIG_PATH="$alsa" GODOT_CLI_VULKAN_GPU=/nonexistent.json \
  GODOT_CLI_ENGINE_TESTS=required nix develop ../.. --command bun --bun vitest run \
  tests/scene/scene-engine.test.ts tests/scenario/run-shapes.test.ts
