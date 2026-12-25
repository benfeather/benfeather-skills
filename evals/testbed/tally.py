#!/usr/bin/env python3
"""Prints what a pilot's runs found, without having a grader judge them.

Usage: tally.py <runs>/<fixture> [condition, default none]

It gives the runs that passed each check and did each counted behaviour, as `evals pilot` does, and
flags a task on which neither varies. For a task whose verdict is its checks and counts alone, the
pilot's judgements would buy nothing.
"""

import json
import sys
from pathlib import Path
from typing import Any


def recorded(folder: Path, condition: str) -> list[tuple[dict[str, Any], dict[str, Any]]]:
    """Each full run of the condition: its record, and the last pass of its checks."""
    runs = [
        (json.loads((run / "run.json").read_text()), json.loads((run / "checks.json").read_text()))
        for run in sorted(folder.iterdir())
        if (run / "checks.json").exists()
    ]
    return [(run, passes[-1]) for run, passes in runs if run["condition"] == condition]


def main(arguments: list[str]) -> int:
    """Prints the tally, and exits 1 when the task is flagged."""
    if len(arguments) not in (1, 2):
        print(__doc__, file=sys.stderr)
        return 2
    runs = recorded(Path(arguments[0]), (*arguments, "none")[1])
    if not runs:
        print("no such runs", file=sys.stderr)
        return 2
    varies = False
    for kind, told in (("results", "passed"), ("counts", "happened")):
        for each in runs[0][1][kind]:
            found = [
                other[told]
                for _, last in runs
                for other in last[kind]
                if other["name"] == each["name"]
            ]
            yes = found.count(True)
            varies = varies or (yes < len(found) if kind == "results" else 0 < yes < len(found))
            print(f"{yes} of {len(found)}  {each['name']}")
    cost = sum(run["costUsd"] for run, _ in runs)
    minutes = sum(run["durationMs"] for run, _ in runs) / 60_000
    each = f"${cost / len(runs):.2f} and {minutes / len(runs):.1f} minutes a run"
    print(f"{len(runs)} runs: {each}, ${cost:.2f} in all")
    if not varies:
        print("flagged: every run passes every check, and no count varies")
    return 0 if varies else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
