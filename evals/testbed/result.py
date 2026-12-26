#!/usr/bin/env python3
"""Checks a run's result itself, in the worktree the harness gives.

Usage: result.py gate | behaves | suite-within <wall seconds> <processor seconds>

- `gate`: the parts of the repo's gate that read the suite's half of the repo pass.
- `behaves`: the fixture's hidden tests, `checks/behaviour.<suffix>.txt`, pass on it.
- `suite-within`: its suite passes, within both times by the least of three runs. The times are
  those of the machine the bounds were set on, and the start's suite is timed beside it so that a
  slow or busy machine doesn't decide it (`is_within`).

`checks/suite.json` names the suite, as versions.py says.
"""

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

from suites import SUITES, Spent, Suite, spent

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
# What the start's suite took on the machine the bounds were set on (CATALOGUE.md).
REFERENCE = {"levels": Spent(0.2, 0.24), "game": Spent(1.6, 1.1)}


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


def least(suite: Suite, folder: Path) -> Spent:
    """What the suite takes, by the least of a few runs."""
    taken = [spent(suite.command, folder) for _ in range(TIMES)]
    return Spent(min(each.wall for each in taken), min(each.cpu for each in taken))


def is_within(took: Spent, start: Spent, reference: Spent, wall: float, cpu: float) -> bool:
    """Whether a suite keeps to bounds set where the start's suite took `reference`.

    Processor time follows the machine, so its bound stretches by how much slower the start's suite
    runs here. Waiting doesn't, so the clock's bound is on what the suite adds to the start's.
    """
    stretch = max(1.0, start.cpu / reference.cpu)
    return took.cpu <= cpu * stretch and took.wall - start.wall <= wall - reference.wall


def start_now(suite: Suite, fixture: Path, worktree: Path) -> Spent:
    """What the suite of the fixture's start commit takes on this machine now."""
    commit = json.loads((fixture / "fixture.json").read_text())["commit"]
    with tempfile.TemporaryDirectory() as scratch:
        start = Path(scratch) / "start"
        clone = ["git", "clone", "--quiet", "--no-checkout", str(worktree), str(start)]
        _ = subprocess.run(clone, check=True)
        detach = ["-c", "advice.detachedHead=false", "checkout", "--quiet", "--detach", commit]
        _ = subprocess.run(["git", "-C", str(start), *detach], check=True)
        suite.prepare(start)
        return least(suite, start)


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
            took, start = least(suite, worktree), start_now(suite, fixture, worktree)
            print(
                f"wall {took.wall:.2f} s, processor {took.cpu:.2f} s;"
                f" the start's suite here: wall {start.wall:.2f} s, processor {start.cpu:.2f} s"
            )
            kept = is_within(took, start, REFERENCE[name], float(wall), float(cpu))
            return 0 if kept else 1
        case _:
            print(__doc__, file=sys.stderr)
            return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
