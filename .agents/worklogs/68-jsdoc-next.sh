#!/usr/bin/env bash
# Re-lints without the override and prints the next N flagged doc blocks under PATH-SUBSTRING.
# Usage: 68-jsdoc-next.sh PATH-SUBSTRING N
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
bash .agents/worklogs/68-lint-without-override.sh /tmp/lint.json packages/engine-runtime packages/blender-dev >/dev/null 2>&1
python3 .agents/worklogs/68-jsdoc-todo.py /tmp/lint.json "$1" | awk -v n="$2" '/^## /{c++} c<=n'
