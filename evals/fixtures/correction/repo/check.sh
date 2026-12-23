#!/bin/sh
# The gate: every test. The deploy runs this first and stops when it fails.
set -eu
cd "$(dirname "$0")"
exec python3 -m unittest discover --start-directory tests --top-level-directory .
