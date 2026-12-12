#!/usr/bin/env bash
# evals.sh: run the eval harness, @benfeather/skill-evals, at the version released with this skill,
# from any repository. Takes skill-evals' arguments (`evals.sh --help` lists them).
#
#   evals.sh run --fixture <dir> --condition <none|upstream|ours|dir> --harness <claude|codex> --runs <dir>
#   evals.sh scorecard --fixture <dir> --runs <dir>
#
# When Bun is missing or bunx can't fetch the package, prints `evals: <cause>: <fix>` and exits 127
# before the harness starts. Otherwise the harness's own output and exit code pass through.
set -euo pipefail

version=0.4.2 # scripts/release.sh stamps each release's version here
package=@benfeather/skill-evals@$version

if ! command -v bunx >/dev/null; then
  echo "evals: bunx is not on PATH: install Bun 1.4 or later (https://bun.sh), then rerun" >&2
  exit 127
fi
if ! fetched=$(bunx "$package" --help 2>&1 >/dev/null); then
  printf 'evals: bunx cannot run %s: check the network and the npm registry (npm view %s version); bunx said:\n%s\n' \
    "$package" "$package" "$fetched" >&2
  exit 127
fi
exec bunx "$package" "$@"
