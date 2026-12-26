#!/usr/bin/env bash
# Prints the commit a testbed fixture starts from, as testbed.bundle holds it under the fixture's
# name. A fixture links this file as its build-repo.sh, and the bundle as its repo.bundle.
# Usage: build-repo.sh [out.bundle, a copy of the one all these fixtures share]
set -euo pipefail

# The link's folder, not this file's
fixture=$(cd "$(dirname "$0")" && pwd)
bundle=$fixture/repo.bundle
[[ $# -eq 0 ]] || cp "$bundle" "$1"
git bundle list-heads "$bundle" "refs/tasks/$(basename "$fixture")" | cut -d ' ' -f 1
