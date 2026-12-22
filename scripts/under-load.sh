#!/usr/bin/env bash
# Runs a command beside 2 busy processes per core, to prove a test holds on a loaded machine:
#   scripts/under-load.sh bun run test
# LOAD_PER_CORE sets another count. The load ends with the command, whatever ends it.
set -euo pipefail

if (($# == 0)); then
  echo "usage: under-load.sh COMMAND [ARG...]" >&2
  exit 2
fi

busy=()
stop() {
  kill "${busy[@]}" 2>/dev/null || true
}
trap stop EXIT
trap 'exit 130' INT TERM

cores=$(getconf _NPROCESSORS_ONLN)
for ((i = 0; i < cores * ${LOAD_PER_CORE:-2}; i++)); do
  # A shell that stops itself once this one is gone, should it be killed outright
  bash -c 'while kill -0 "$1" 2>/dev/null; do for ((n = 0; n < 200000; n++)); do :; done; done' busy "$$" &
  busy+=("$!")
done

"$@"
