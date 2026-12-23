#!/usr/bin/env python3
"""Prints the fixtures whose self-tests the gate must run, as paths from evals/, one a line.

A fixture's self-test runs when a file in its folder, or in the eval code every self-test rests on,
differs from the merge-base with origin/master, whether committed or not. EVALS_SELF_TESTS=all asks
for every fixture, as CI does, where the gate also runs on master itself.
"""

import os
import subprocess
import sys
from collections.abc import Iterable
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BASE = "origin/master"
FIXTURES = "evals/fixtures/"
SHARED = ("evals/scripts/", "packages/evals/")
SCOPE = "EVALS_SELF_TESTS"


def git(repo: Path, *args: str) -> str:
    """A git command's output in a repo; a failure raises with git's reason shown."""
    return subprocess.run(
        ["git", "-C", repo, *args], check=True, stdout=subprocess.PIPE, text=True
    ).stdout


def changed_files(repo: Path) -> set[str]:
    """Every file that differs from the merge-base with BASE, by its path from the repo's root.

    Uncommitted, untracked and deleted files count, and so does a renamed file's old path.
    """
    fork = git(repo, "merge-base", "HEAD", BASE).strip()
    differing = git(repo, "diff", "--name-only", "--no-renames", "--no-relative", "-z", fork)
    untracked = git(repo, "ls-files", "--others", "--exclude-standard", "-z")
    return {path for path in (differing + untracked).split("\0") if path}


def to_test(fixtures: Iterable[str], changed: Iterable[str]) -> list[str]:
    """The fixtures, by name, that these changed files can break."""
    paths = tuple(changed)
    if any(path.startswith(SHARED) for path in paths):
        return sorted(fixtures)
    return sorted(
        name for name in fixtures if any(path.startswith(f"{FIXTURES}{name}/") for path in paths)
    )


def main() -> int:
    """Prints the fixtures to test, says how many it left out, and returns the exit code."""
    scope = os.environ.get(SCOPE, "")
    if scope not in ("", "all"):
        print(f"{SCOPE} is {scope!r}: set it to 'all', or leave it unset", file=sys.stderr)
        return 2
    fixtures = [path.name for path in (ROOT / FIXTURES).iterdir() if path.is_dir()]
    try:
        chosen = sorted(fixtures) if scope == "all" else to_test(fixtures, changed_files(ROOT))
    except subprocess.CalledProcessError:
        print(f"can't compare with {BASE}: run `git fetch origin master`", file=sys.stderr)
        return 1
    if left_out := len(fixtures) - len(chosen):
        print(f"{left_out} unchanged fixtures not self-tested ({SCOPE}=all does)", file=sys.stderr)
    for name in chosen:
        print(f"fixtures/{name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
