#!/usr/bin/env bash
# #133: godot-cli's tests under a hostile system and global git config (hostile.gitconfig). Pass test
# files to narrow the run; none runs the whole suite. Run from the repository root.
set -euo pipefail
hostile=$PWD/.agents/worklogs/132-133/hostile.gitconfig
cd packages/godot-cli
GIT_CONFIG_SYSTEM=$hostile GIT_CONFIG_GLOBAL=$hostile GODOT_CLI_ENGINE_TESTS=required \
  nix develop ../.. --command bun --bun vitest run "$@"
