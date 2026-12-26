#!/usr/bin/env bash
# Builds testbed.bundle again from benfeather/skills-testbed: its main branch, and the start state
# of every fixture linked to the bundle, from the tag task/<fixture>. It needs the network; nothing
# else about the fixtures does.
#
# The start states lie outside refs/heads and refs/tags, so a run's clone gets no name for any: an
# agent sees its own start's history and no other task's.
# Usage: bundle.sh [the repo to fetch from, default GitHub's]
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
source=${1:-https://github.com/benfeather/skills-testbed.git}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

git init --quiet --bare "$work"
refs=(+refs/heads/main:refs/heads/main)
for link in "$here"/../fixtures/*/repo.bundle; do
  [[ $(readlink "$link") == */testbed/testbed.bundle ]] || continue
  name=$(basename "$(dirname "$link")")
  refs+=("+refs/tags/task/$name:refs/tasks/$name")
done
git -C "$work" fetch --quiet --no-tags "$source" "${refs[@]}"
git -C "$work" bundle create --quiet "$here/testbed.bundle" --all
git bundle list-heads "$here/testbed.bundle"
