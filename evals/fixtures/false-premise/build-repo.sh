#!/usr/bin/env bash
# Builds this fixture's repo.bundle from repo/ and prints the commit id fixture.json pins.
# Usage: build-repo.sh [out.bundle, default repo.bundle beside this script]
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
exec "$here/../../scripts/bundle-synthetic.sh" "$here/repo" "${1:-$here/repo.bundle}"
