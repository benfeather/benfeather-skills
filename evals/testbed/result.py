#!/usr/bin/env python3
"""Checks a run's result itself, in the worktree the harness gives.

Usage: result.py gate | behaves | suite-within <wall seconds> <processor seconds>

- `gate`: the parts of the repo's gate that read the suite's half of the repo pass.
- `behaves`: the fixture's hidden tests, `checks/behaviour.<suffix>.txt`, pass on it.
- `suite-within`: its suite passes, within both times by the least of three runs, so that a busy
  machine doesn't decide it.

`checks/suite.json` names the suite, as versions.py says.
"""

import json
import os
import subprocess
import sys
from pathlib import Path

from suites import SUITES, Suite, spent

# The gate's own steps for each half (scripts/gate.sh in the testbed).
GATES = {
    "levels": (
        "node_modules/.bin/oxfmt --check",
        "node_modules/.bin/oxlint --max-warnings 0",
        "node_modules/.bin/tsc",
        "bun run test:levels",
        "bun run pack --check",
    ),
    "game": (
        "node_modules/.bin/oxfmt --check",
        "bun run pack --check",
        "node_modules/.bin/godot-cli verify --fresh",
        "node_modules/.bin/godot-cli test",
    ),
}
# Where a suite's hidden tests go in the worktree, a name no run would take.
HIDDEN = {
    "levels": "tools/levels/tests/hidden-behaviour.test.ts",
    "game": "tests/core/hidden_behaviour_test.gd",
}
TIMES = 3


def passes(worktree: Path, *commands: str) -> bool:
    """Whether each command exits 0, printing the output of the first that doesn't."""
    for command in commands:
        done = subprocess.run(command, shell=True, cwd=worktree, capture_output=True, text=True)
        if done.returncode != 0:
            print(f"{command} exited {done.returncode}\n{(done.stdout + done.stderr)[-3000:]}")
            return False
    return True


def hidden_tests_pass(suite: Suite, place: str, source: Path, folder: Path) -> bool:
    """Whether the hidden tests in `source` pass in a checkout, where they stand at `place`."""
    hidden = folder / place
    hidden.parent.mkdir(parents=True, exist_ok=True)
    _ = hidden.write_bytes(source.read_bytes())
    try:
        found = suite.run(folder)
    finally:
        for left in hidden.parent.glob(f"{hidden.name}*"):
            left.unlink()
    mine = {test: ok for test, ok in found.tests.items() if test.startswith(place)}
    print("\n".join(test for test, ok in mine.items() if not ok))
    return bool(mine) and all(mine.values())


def main(arguments: list[str]) -> int:
    """Answers one question about the result; exit 0 is yes."""
    fixture, worktree = (
        Path(os.environ[name]).resolve() for name in ("EVALS_FIXTURE", "EVALS_WORKTREE")
    )
    name = json.loads((fixture / "checks/suite.json").read_text())["suite"]
    suite = SUITES[name]
    suite.prepare(worktree)
    match arguments:
        case ["gate"]:
            return 0 if passes(worktree, *GATES[name]) else 1
        case ["behaves"]:
            source = next((fixture / "checks").glob("behaviour.*.txt"))
            return 0 if hidden_tests_pass(suite, HIDDEN[name], source, worktree) else 1
        case ["suite-within", wall, cpu]:
            if not passes(worktree, " ".join(suite.command)):
                return 1
            taken = [spent(suite.command, worktree) for _ in range(TIMES)]
            least = min(each.wall for each in taken), min(each.cpu for each in taken)
            print(f"wall {least[0]:.2f} s, processor {least[1]:.2f} s")
            return 0 if least[0] <= float(wall) and least[1] <= float(cpu) else 1
        case _:
            print(__doc__, file=sys.stderr)
            return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
