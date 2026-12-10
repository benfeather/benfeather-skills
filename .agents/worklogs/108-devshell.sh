#!/usr/bin/env bash
# Runs a command in the dev shell: this checkout's flake once #90 lands, #90's worktree until then.
set -euo pipefail
root=$(git rev-parse --show-toplevel)
if [[ -f "$root/flake.nix" ]]; then
  flake=$root
else
  flake=$(git -C "$root" worktree list --porcelain | sed -n 's/^worktree \(.*90-linux-ci\)$/\1/p')
fi
exec nix develop "$flake" --command "$@"
