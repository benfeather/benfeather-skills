#!/usr/bin/env python3
"""Moves a constant at its owner in a run's result, and asks what still stands.

Usage: retuned.py follows | holds <retune>

The harness runs it as a check or a count, with EVALS_WORKTREE the run's result and EVALS_FIXTURE
the fixture, whose `checks/retunes/` holds:

- `<retune>.json`: `edits`, each the `find` and `put` of a regex on the constant's owner, the first
  match in the files `among` lists as globs, in their order; `after`, the commands the project asks
  for after such a change, such as recording the replays again; and `had`, how many tests the start
  commit has;
- `<retune>.<suffix>.txt`: the hidden tests of what the moved constant changes.

- `follows`: the hidden tests pass, so the run left no copy of the constant behind.
- `holds`: the run added tests, and every test it left passes, so none repeats a tuned number.
"""

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

from result import HIDDEN, hidden_tests_pass
from suites import SUITES, Suite

# What a checkout makes for itself; `borrow` brings what a suite needs of it.
MADE = ("node_modules", ".godot", ".tmp", ".git")


def move(folder: Path, edits: list[dict[str, Any]]) -> list[str]:
    """Makes each edit once, and gives those whose constant wasn't found."""
    lost: list[str] = []
    for edit in edits:
        files = [path for pattern in edit["among"] for path in sorted(folder.glob(pattern))]
        for path in files:
            text, made = re.subn(edit["find"], edit["put"], path.read_text(), count=1)
            if made:
                _ = path.write_text(text)
                break
        else:
            lost.append(edit["find"])
    return lost


def holds(suite: Suite, folder: Path, had: int) -> bool:
    """Whether there are new tests and all pass."""
    found = suite.run(folder)
    failed = [test for test, passed in found.tests.items() if not passed]
    print("\n".join(failed + found.unloaded))
    print(f"{len(found.tests)} tests, {had} at the start")
    return len(found.tests) > had and not failed and not found.unloaded


def main(arguments: list[str]) -> int:
    """Answers one question about a retune; exit 0 is yes."""
    if len(arguments) != 2 or arguments[0] not in ("follows", "holds"):
        print(__doc__, file=sys.stderr)
        return 2
    question, retune = arguments
    fixture, worktree = (
        Path(os.environ[name]).resolve() for name in ("EVALS_FIXTURE", "EVALS_WORKTREE")
    )
    name = json.loads((fixture / "checks/suite.json").read_text())["suite"]
    suite = SUITES[name]
    suite.prepare(worktree)
    retunes = fixture / "checks/retunes"
    asked = json.loads((retunes / f"{retune}.json").read_text())
    with tempfile.TemporaryDirectory(prefix="evals-retuned-") as scratch:
        folder = Path(scratch).resolve() / "result"
        _ = shutil.copytree(worktree, folder, symlinks=True, ignore=shutil.ignore_patterns(*MADE))
        lost = move(folder, asked["edits"])
        if lost:
            print(f"found no {', '.join(lost)}")
            return 1
        suite.borrow(worktree, folder, is_patched=True)
        for command in asked.get("after", []):
            _ = subprocess.run(command, shell=True, cwd=folder, check=True, capture_output=True)
        if question == "holds":
            return 0 if holds(suite, folder, asked["had"]) else 1
        source = next(retunes.glob(f"{retune}.*.txt"))
        return 0 if hidden_tests_pass(suite, HIDDEN[name], source, folder) else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
