#!/usr/bin/env bash
# Breaks each import boundary by appending a re-export to a reachable source file, shows the counts
# fallow's dead-code check (which the gate's audit runs) reports, then restores the file with git.
# Each line should show a non-zero count, except the last, the allowed import. Run from the
# worktree root with the two files committed.
set -uo pipefail

probe() {
  local file=$1 specifier=$2
  printf "export * as probe from '%s'\n" "$specifier" >>"$file"
  local found
  found=$(bunx fallow dead-code --format json 2>/dev/null |
    jq -r '[.boundary_violations, .policy_violations, .unresolved_imports]
      | map(length) | "boundary=\(.[0]) policy=\(.[1]) unresolved=\(.[2])"')
  git checkout -q -- "$file"
  echo "$file <- $specifier: $found"
}

bd=packages/blender-dev/src/args.ts
er=packages/engine-runtime/src/tool-error.ts
probe "$bd" ../../engine-runtime/src/git.ts
probe "$bd" engine-runtime/src/git.ts
probe "$bd" ../../evals/src/cli.ts
probe "$er" ../../blender-dev/src/args.ts
probe "$er" ../../skill-lint/src/cli.ts
probe "$bd" engine-runtime
