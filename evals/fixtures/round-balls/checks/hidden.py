#!/usr/bin/env python3
"""Runs one of a fixture's files of hidden tests on a run's result.

Usage: hidden.py <file in the fixture's checks/>

`result.py behaves` runs a fixture's only such file. A task that asks two things of the result, such
as what was built and what was left alone, keeps a file for each, and a check for each file.
`checks/suite.json` names the suite, as versions.py says.
"""

import json
import os
import sys
from pathlib import Path

from result import HIDDEN, hidden_tests_pass
from suites import SUITES


def main(arguments: list[str]) -> int:
    """Answers for the result in EVALS_WORKTREE; exit 0 is yes."""
    if len(arguments) != 1:
        print(__doc__, file=sys.stderr)
        return 2
    checks, worktree = (
        Path(os.environ["EVALS_FIXTURE"]).resolve() / "checks",
        Path(os.environ["EVALS_WORKTREE"]).resolve(),
    )
    name = json.loads((checks / "suite.json").read_text())["suite"]
    suite = SUITES[name]
    suite.prepare(worktree)
    passed = hidden_tests_pass(suite, HIDDEN[name], checks / arguments[0], worktree)
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
