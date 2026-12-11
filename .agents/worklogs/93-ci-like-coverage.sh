#!/usr/bin/env bash
# Runs godot-cli's whole suite with coverage as CI's runner (ubuntu-latest, run 48714915901) would,
# then lists each uncovered statement, function and branch arm. It gives the machine's differences:
#   - no sound server or ALSA card, and no NVIDIA Vulkan driver (as 93-ci-like.sh does);
#   - no reflinks in the tests' scratch folder (its ext4): TMPDIR is a tmpfs;
#   - an ambient `git lfs install` (filter.lfs.* in /etc/gitconfig or ~/.gitconfig), which the
#     tests' private XDG_CONFIG_HOME doesn't hide, as it hides this machine's ~/.config/git/config:
#     git reads a system config holding it.
# The relay's discovery race needs load instead: 93-discovery-race.sh.
# The tmpfs holds 16 GB, under doctor's 20 GB warning, so disk.test.ts's "no warning" test fails here
# and nowhere else: coverage still reports.
# Usage (from anywhere in the checkout): 93-ci-like-coverage.sh [TEST-FILE...]
set -uo pipefail
root=$(git rev-parse --show-toplevel)
work=$(mktemp -d /dev/shm/93-ci-like-XXXXXX)
trap 'rm -rf "$work"' EXIT
: >"$work/alsa.conf"
: >"$work/gitconfig"
printf '[filter "lfs"]\n\tclean = git-lfs clean -- %%f\n\tsmudge = git-lfs smudge -- %%f\n\tprocess = git-lfs filter-process\n\trequired = true\n' >"$work/gitconfig-system"
mkdir "$work/tmp"
cd "$root/packages/godot-cli" || exit 1
PULSE_SERVER=unix:/nonexistent ALSA_CONFIG_PATH="$work/alsa.conf" \
  GODOT_CLI_VULKAN_GPU=/nonexistent.json GIT_CONFIG_GLOBAL="$work/gitconfig" \
  GIT_CONFIG_SYSTEM="$work/gitconfig-system" TMPDIR="$work/tmp" GODOT_CLI_ENGINE_TESTS=required \
  nix develop "$root" --command bun --bun vitest run --coverage --coverage.reportOnFailure "$@" >/tmp/93-ci-like-coverage.log 2>&1
code=$?
grep -E 'Test Files|Tests |FAIL|All files' /tmp/93-ci-like-coverage.log | head -20
python3 "$root/.agents/worklogs/68-gaps.py" .tmp/coverage/coverage-final.json
exit "$code"
