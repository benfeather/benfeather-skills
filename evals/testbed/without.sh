#!/usr/bin/env bash
# Runs a check with one file of the run's result out of the way, such as the reply it was asked to
# leave, which the repo's format check would read as part of the project. The file is put back after.
# Usage: without.sh <file> <command>...
set -euo pipefail

file=$EVALS_WORKTREE/$1
shift
aside=$(mktemp -d)
trap '[[ ! -e $aside/file ]] || mv "$aside/file" "$file"; rmdir "$aside"' EXIT
[[ ! -e $file ]] || mv "$file" "$aside/file"
"$@"
