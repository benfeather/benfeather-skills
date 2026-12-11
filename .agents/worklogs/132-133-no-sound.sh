#!/usr/bin/env bash
# #132: the drawn scenario run's no-sound engine test and copyCommand's unit tests, under CI's
# no-sound settings (no PulseAudio server, an ALSA config with no card). Run from the repository root.
set -euo pipefail
alsa=$(mktemp)
trap 'rm -f "$alsa"' EXIT
cd packages/godot-cli
PULSE_SERVER=unix:/nonexistent ALSA_CONFIG_PATH="$alsa" GODOT_CLI_ENGINE_TESTS=required \
  nix develop ../.. --command bun --bun vitest run \
  tests/scenario/no-sound-engine.test.ts tests/scenario/copies.test.ts
