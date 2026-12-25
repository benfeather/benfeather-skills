"""The testbed's two test suites: which files hold their tests, and how to run them."""

import json
import os
import resource
import subprocess
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Protocol

# A suite takes a second or two, so one still running then hangs.
SUITE_SECONDS = 120


@dataclass(frozen=True)
class Results:
    """What a suite found: each test and whether it passed, and the files that didn't load."""

    tests: dict[str, bool]
    unloaded: list[str] = field(default_factory=list)

    @property
    def is_green(self) -> bool:
        """Whether tests ran, all passed, and every file loaded."""
        return bool(self.tests) and all(self.tests.values()) and not self.unloaded


class Suite(Protocol):
    """One suite of the testbed."""

    @property
    def test_files(self) -> tuple[str, ...]:
        """Globs from the repo's root for its test files and what they share."""
        ...

    @property
    def at_once(self) -> int:
        """How many of its runs a check starts side by side."""
        ...

    @property
    def command(self) -> tuple[str, ...]:
        """How the repo runs it."""
        ...

    def prepare(self, folder: Path) -> None:
        """Sets up a fresh checkout to run it."""
        ...

    def borrow(self, prepared: Path, folder: Path, is_patched: bool) -> None:
        """Sets up a copy of a prepared checkout, whose source may be patched."""
        ...

    def run(self, folder: Path) -> Results:
        """Runs it in a checkout that is set up."""
        ...


def install(folder: Path) -> None:
    """Installs a checkout's packages, unless they are there; from Bun's cache once fetched."""
    if not (folder / "node_modules").exists():
        subprocess.run(
            ["bun", "install", "--frozen-lockfile", "--ignore-scripts"],
            cwd=folder,
            check=True,
            capture_output=True,
        )


class LevelsSuite:
    """The vitest tests of the `levels` tool."""

    test_files = ("tools/**/*.test.ts", "tools/levels/tests/**/*")
    at_once = 4
    command = ("bun", "run", "test:levels")

    def prepare(self, folder: Path) -> None:
        install(folder)

    def borrow(self, prepared: Path, folder: Path, is_patched: bool) -> None:
        del is_patched
        (folder / "node_modules").symlink_to(prepared / "node_modules")

    def run(self, folder: Path) -> Results:
        with tempfile.TemporaryDirectory(prefix="evals-vitest-") as scratch:
            report = Path(scratch) / "report.json"
            subprocess.run(
                [*self.command, "--reporter=json", f"--outputFile={report}"],
                cwd=folder,
                capture_output=True,
                timeout=SUITE_SECONDS,
            )
            found = json.loads(report.read_text())["testResults"]
        tests: dict[str, bool] = {}
        for file in found:
            name = Path(file["name"]).relative_to(folder)
            for test in file["assertionResults"]:
                key = f"{name}: {test['fullName']}"
                tests[key] = tests.get(key, True) and test["status"] == "passed"
        unloaded = [
            str(Path(file["name"]).relative_to(folder))
            for file in found
            if file["status"] == "failed" and not file["assertionResults"]
        ]
        return Results(tests, unloaded)


SUITES: dict[str, Suite] = {"levels": LevelsSuite()}


@dataclass(frozen=True)
class Spent:
    """What a command took: seconds on the clock, and of processor time in it and its children."""

    wall: float
    cpu: float


def spent(command: tuple[str, ...], folder: Path) -> Spent:
    """Runs a command that must pass, and says what it took."""
    before, start = resource.getrusage(resource.RUSAGE_CHILDREN), os.times().elapsed
    subprocess.run(command, cwd=folder, check=True, capture_output=True, timeout=SUITE_SECONDS)
    after, end = resource.getrusage(resource.RUSAGE_CHILDREN), os.times().elapsed
    cpu = after.ru_utime + after.ru_stime - before.ru_utime - before.ru_stime
    return Spent(end - start, cpu)
