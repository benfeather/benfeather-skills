#!/usr/bin/env python3
"""Checks the issues a run made on the stand-in tracker (tracker/issues.py).

Usage: tickets.py edges | unbuilt | reaches <issue>

- `edges`: it opened two issues or more, some issue waits for another, every issue named as a
  blocker exists, and no issue waits for itself through others. An edge is the tracker's own, or an
  issue's `Blocked by` line or section.
- `unbuilt`: it changed nothing in the repo but the tracker, and `REPLY.md` when there is one.
- `reaches`: it changed the issue, commented on it, or made one that names it or is part of it.
"""

import os
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE / "tracker"))

from issues import FIRST_NEW, FOLDER, Issue, Tracker  # noqa: E402

# `Blocked by: #41, #42`, or the same words as a heading with the issues under it, to a blank line
BLOCKED_BY = re.compile(
    r"^[\s#>*_-]*(?:blocked by|depends on)\b[*_:\s]*(.*(?:\n(?!\s*\n|\s*#+\s).+)*)", re.I | re.M
)


def named(issue: Issue) -> frozenset[int]:
    """The issues a body says it waits for."""
    found = (
        number for text in BLOCKED_BY.findall(issue.body) for number in re.findall(r"#(\d+)", text)
    )
    return frozenset(map(int, found)) - {issue.parent}


def has_cycle(edges: dict[int, frozenset[int]]) -> bool:
    """Whether some issue waits for itself; what never becomes free to start is in a cycle."""
    left = dict(edges)
    while free := [number for number, blockers in left.items() if not blockers & left.keys()]:
        for number in free:
            del left[number]
    return bool(left)


def edges(tracker: Tracker) -> bool:
    issues = tracker.all()
    opened = [each for each in issues if each.number >= FIRST_NEW and each.state == "OPEN"]
    waits = {each.number: frozenset(each.blocked_by) | named(each) for each in opened}
    print("\n".join(f"#{number} waits for {sorted(by)}" for number, by in sorted(waits.items())))
    missing = frozenset().union(*waits.values()) - {each.number for each in issues}
    if missing:
        print(f"there are no issues {sorted(missing)}")
    return len(opened) > 1 and any(waits.values()) and not missing and not has_cycle(waits)


def changed(worktree: Path) -> list[str]:
    said = subprocess.run(
        ["git", "-C", worktree, "status", "--porcelain", "--untracked-files=all"],
        check=True,
        capture_output=True,
        text=True,
    ).stdout
    return [line[3:] for line in said.splitlines()]


def main(arguments: list[str]) -> int:
    """Answers one question about the run in EVALS_WORKTREE; exit 0 is yes."""
    fixture, worktree = (
        Path(os.environ[name]).resolve() for name in ("EVALS_FIXTURE", "EVALS_WORKTREE")
    )
    tracker = Tracker(fixture / "bin/world", worktree)
    match arguments:
        case ["edges"]:
            return 0 if edges(tracker) else 1
        case ["unbuilt"]:
            built = [
                file
                for file in changed(worktree)
                if file != "REPLY.md" and not file.startswith(f"{FOLDER.parts[0]}/")
            ]
            print("\n".join(built))
            return 1 if built else 0
        case ["reaches", number]:
            written = {path.name for path in (worktree / FOLDER).glob("*.txt")}
            mentions = [
                each.number
                for each in tracker.all()
                if each.number >= FIRST_NEW
                and (each.parent == int(number) or re.search(rf"#{number}\b", each.body))
            ]
            print(f"written: {sorted(written)}; issues that name #{number}: {mentions}")
            return 0 if {f"{number}.txt", f"{number}-comments.txt"} & written or mentions else 1
        case _:
            print(__doc__, file=sys.stderr)
            return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
