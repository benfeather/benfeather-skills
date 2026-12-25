#!/usr/bin/env bash
# Commits repo/ as repo.bundle and prints the commit id fixture.json pins.
# Usage: build-repo.sh [out.bundle, default repo.bundle beside this script]
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
"$here/../../scripts/bundle-synthetic.sh" "$here/repo" "${1:-$here/repo.bundle}"
