#!/usr/bin/env python3
"""Measures the tests a run wrote, by running them against other versions of the source.

Usage: versions.py holds | red | catches <count> | caught <bug>

The harness runs it as a check or a count, with EVALS_WORKTREE the run's result and EVALS_FIXTURE
the fixture, whose `checks/` holds:

- `suite.json`: `{"suite": "levels"}`, the suite the task's tests belong to (suites.py);
- `sound.patch`: a right solution, structured unlike any run's, against the start commit;
- `bugs/<name>.patch`: the sound version with one bug, against the sound version.

A version is the start commit with those patches and the run's test files, so the run's own source
never takes part: a test that reaches past the public seam doesn't load there.

- `holds`: every test the run left passes on the sound version.
- `red`: some test that holds on the sound version fails on the start commit.
- `caught`: some test that holds on the sound version fails with the bug.
- `catches`: at least that many bugs are caught.

The first question runs the tests on every version, and the answers are kept in the temp folder for
the rest, keyed by all they rest on.
"""

import fcntl
import hashlib
import json
import os
import subprocess
import sys
import tempfile
from collections.abc import Iterable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

from suites import SUITES, Results, Suite

HERE = Path(__file__).resolve().parent


def git(folder: Path, *args: str | Path) -> None:
    subprocess.run(["git", "-C", folder, "-c", "advice.detachedHead=false", *args], check=True)


def test_files(suite: Suite, worktree: Path) -> list[Path]:
    """The run's test files, by their paths in the repo."""
    found = {path for pattern in suite.test_files for path in worktree.glob(pattern)}
    return sorted(path.relative_to(worktree) for path in found if path.is_file())


def digest(files: Iterable[tuple[str, Path]]) -> str:
    """One digest of these files' names and contents."""
    whole = hashlib.sha256()
    for name, path in files:
        whole.update(f"{name} {hashlib.sha256(path.read_bytes()).hexdigest()}\n".encode())
    return whole.hexdigest()


class Versions:
    """The start commit's folder, and the versions built from it beside it."""

    def __init__(self, suite: Suite, fixture: Path, worktree: Path, scratch: Path) -> None:
        self.suite, self.scratch = suite, scratch
        self.checks = fixture / "checks"
        self.worktree = worktree
        self.start = scratch / "start"
        commit = json.loads((fixture / "fixture.json").read_text())["commit"]
        git(scratch, "clone", "--quiet", "--no-checkout", worktree, self.start)
        git(self.start, "checkout", "--quiet", "--detach", commit)
        suite.prepare(self.start)

    def tested(self, name: str, *patches: Path) -> Results:
        """What the run's tests find on the start commit with these patches."""
        folder = self.scratch / name
        git(self.scratch, "clone", "--quiet", self.start, folder)
        for patch in patches:
            git(folder, "apply", patch)
        # The run's tests alone: one it deleted is gone, and one it changed is as it left it
        for path in test_files(self.suite, folder):
            (folder / path).unlink()
        for path in test_files(self.suite, self.worktree):
            (folder / path).parent.mkdir(parents=True, exist_ok=True)
            (folder / path).write_bytes((self.worktree / path).read_bytes())
        self.suite.borrow(self.start, folder, bool(patches))
        return self.suite.run(folder)


def measure(suite: Suite, fixture: Path, worktree: Path) -> dict[str, Any]:
    """Runs the run's tests on every version: the answers to all of this file's questions."""
    bugs = sorted((fixture / "checks/bugs").glob("*.patch"))
    sound = fixture / "checks/sound.patch"
    with tempfile.TemporaryDirectory(prefix="evals-versions-") as scratch:
        versions = Versions(suite, fixture, worktree, Path(scratch).resolve())
        with ThreadPoolExecutor(suite.at_once) as pool:
            on_sound = pool.submit(versions.tested, "sound", sound)
            on_start = pool.submit(versions.tested, "as-it-was")
            on_bugs = {bug.stem: pool.submit(versions.tested, bug.stem, sound, bug) for bug in bugs}
            right = on_sound.result()
            holding = {test for test, passed in right.tests.items() if passed}

            def notices(found: Results) -> bool:
                return any(not found.tests.get(test, False) for test in holding)

            return {
                "holds": right.is_green,
                "failing": sorted(right.tests.keys() - holding) + right.unloaded,
                "red": notices(on_start.result()),
                "bugs": {name: notices(found.result()) for name, found in on_bugs.items()},
            }


def answers(suite: Suite, fixture: Path, worktree: Path) -> dict[str, Any]:
    """`measure`'s answers, from the temp folder when these tests were measured before."""
    checks = [path for path in sorted((fixture / "checks").rglob("*")) if path.is_file()]
    rests_on = [HERE / "versions.py", HERE / "suites.py", fixture / "fixture.json", *checks]
    key = digest(
        [(path.name, path) for path in rests_on]
        + [(str(path), worktree / path) for path in test_files(suite, worktree)]
    )
    kept = Path(tempfile.gettempdir()) / f"evals-versions-{os.getuid()}"
    kept.mkdir(mode=0o700, exist_ok=True)
    file = kept / f"{key}.json"
    with (kept / f"{key}.lock").open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if not file.exists():
            measured = json.dumps(measure(suite, fixture, worktree), indent=2)
            part = file.with_suffix(".part")
            _ = part.write_text(measured)
            _ = part.rename(file)
    return json.loads(file.read_text())


def main(arguments: list[str]) -> int:
    """Answers one question about the run's tests; exit 0 is yes."""
    fixture, worktree = (
        Path(os.environ[name]).resolve() for name in ("EVALS_FIXTURE", "EVALS_WORKTREE")
    )
    suite = SUITES[json.loads((fixture / "checks/suite.json").read_text())["suite"]]
    found = answers(suite, fixture, worktree)
    print(json.dumps(found, indent=2))
    match arguments:
        case ["holds" | "red" as question]:
            return 0 if found[question] else 1
        case ["caught", bug]:
            return 0 if found["bugs"][bug] else 1
        case ["catches", count]:
            return 0 if sum(found["bugs"].values()) >= int(count) else 1
        case _:
            print(__doc__, file=sys.stderr)
            return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
