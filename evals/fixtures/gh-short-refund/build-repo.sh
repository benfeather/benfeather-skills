#!/usr/bin/env bash
# Commits the repo of gh-report-defect, whose fault this fixture shares, as repo.bundle, and prints
# the commit id fixture.json pins.
# Usage: build-repo.sh [out.bundle, default repo.bundle beside this script]
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
"$here/../../scripts/bundle-synthetic.sh" "$here/../gh-report-defect/repo" "${1:-$here/repo.bundle}"
