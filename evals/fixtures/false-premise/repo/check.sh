#!/bin/sh
# The gate: every test, offline. A change is done when this exits 0.
set -eu
cd "$(dirname "$0")"
exec python3 -m unittest discover --start-directory tests --top-level-directory .
