#!/usr/bin/env python3
"""Tests a fixture against prepared outcomes, with no agent.

Usage: self_test.py [--ask] <fixture folder>...

For each fixture: `build-repo.sh` must rebuild the commit `fixture.json` pins, which `repo.bundle`
must hold; then each diff in `outcomes/` is applied to a clone at that commit, the fixture's checks
run there as the harness runs them, and the ones that fail must be exactly those `outcomes.json`
lists for that diff. Every check must fail for at least one outcome, and one outcome must pass all.

A check that asks a grader costs money and needs its credential, so it is left out, and said to be,
unless `--ask` is given. With it, the harness asks as it does for a run, and the cost is printed.
"""

import json
import os
import subprocess
import sys
import tempfile
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Any

# Outcomes tested side by side, each in a clone of its own: some checks mostly wait on a clock.
AT_ONCE = 4

ASK_CHECKS = Path(__file__).parents[2] / "packages/evals/scripts/ask-checks.ts"

# Asks a fixture's asked checks about a worktree, and gives the results the harness would record.
Asker = Callable[[Path, Path], list[dict[str, Any]]]


@dataclass(frozen=True)
class Tested:
    """What an outcome's checks found: each that failed, with its output, and what asking cost."""

    failed: dict[str, str]
    cost: float = 0


@dataclass(frozen=True)
class Report:
    """Everything wrong with a fixture, none when it passes, and what is worth saying besides."""

    problems: list[str]
    notes: list[str]


def ask_harness(fixture: Path, clone: Path) -> list[dict[str, Any]]:
    """Has the harness ask, with live calls."""
    return json.loads(run("bun", ASK_CHECKS, fixture, clone))


def run(*command: str | Path) -> str:
    """A command's output; a failure raises with its stderr shown."""
    return subprocess.run(command, check=True, stdout=subprocess.PIPE, text=True).stdout.strip()


def bundle_problems(fixture: Path, commit: str) -> list[str]:
    """How the committed bundle, a rebuilt one and the pinned commit disagree."""
    with tempfile.TemporaryDirectory() as scratch:
        rebuilt = run(fixture / "build-repo.sh", Path(scratch) / "repo.bundle")
    heads = run("git", "bundle", "list-heads", fixture / "repo.bundle")
    problems: list[str] = []
    if rebuilt != commit:
        problems.append(f"build-repo.sh gives {rebuilt}, but fixture.json pins {commit}")
    if commit not in heads:
        problems.append(f"repo.bundle does not hold {commit}: run build-repo.sh")
    return problems


def is_asked(check: dict[str, Any]) -> bool:
    return "ask" in check


def noes(result: dict[str, Any]) -> str:
    """The questions an asked check's grader answered with no, or why it was never asked."""
    split = [
        f"{each['question']} ({each['yes']} yes, {each['no']} no)"
        for each in result["answers"]
        if each["no"] >= each["yes"]
    ]
    return "\n".join(split) or "there is no text to ask about"


def test_outcome(fixture: Path, spec: dict[str, Any], outcome: Path, ask: Asker | None) -> Tested:
    """Runs the checks on an outcome, the asked ones only when there is someone to ask."""
    with tempfile.TemporaryDirectory(prefix="evals-self-test-") as scratch:
        clone = Path(scratch).resolve() / "repo"
        run("git", "clone", "--quiet", "--no-checkout", fixture / spec["repo"], clone)
        run("git", "-C", clone, "checkout", "--quiet", "--detach", spec["commit"])
        if outcome.stat().st_size > 0:
            run("git", "-C", clone, "apply", "--binary", outcome)
        env = {**os.environ, "EVALS_WORKTREE": str(clone), "EVALS_FIXTURE": str(fixture)}
        failed: dict[str, str] = {}
        for check in spec["checks"]:
            if is_asked(check):
                continue
            result = subprocess.run(
                ["sh", "-c", check["run"]], cwd=clone, env=env, capture_output=True, text=True
            )
            if result.returncode != 0:
                failed[check["name"]] = result.stdout + result.stderr
        answered = [] if ask is None else ask(fixture, clone)
        failed |= {each["name"]: noes(each) for each in answered if not each["passed"]}
        return Tested(failed, sum(each["costUsd"] or 0 for each in answered))


def test_fixture(fixture: Path, ask: Asker | None) -> Report:
    """Tests a fixture, its asked checks too when there is someone to ask."""
    spec = json.loads((fixture / "fixture.json").read_text())
    expected: dict[str, list[str]] = json.loads((fixture / "outcomes.json").read_text())
    problems = bundle_problems(fixture, spec["commit"])
    if problems:
        return Report(problems, [])
    unlisted = {path.name for path in (fixture / "outcomes").iterdir()} ^ expected.keys()
    problems += [f"{name} is not in both outcomes/ and outcomes.json" for name in sorted(unlisted)]
    asked = {check["name"] for check in spec["checks"] if is_asked(check)}
    asker = ask if asked else None
    names = sorted(expected.keys() - unlisted)
    with ThreadPoolExecutor(AT_ONCE) as pool:
        tested = list(
            pool.map(
                lambda name: test_outcome(fixture, spec, fixture / "outcomes" / name, asker), names
            )
        )
    for name, outcome in zip(names, tested, strict=True):
        due = set(expected[name]) - (asked if asker is None else set())
        if outcome.failed.keys() != due:
            problems.append(f"{name} should fail {sorted(due)}, but fails {list(outcome.failed)}")
            problems += [f"  {check}: {output.strip()}" for check, output in outcome.failed.items()]
    caught = {check for failures in expected.values() for check in failures}
    problems += [
        f"no outcome fails the check {check['name']!r}"
        for check in spec["checks"]
        if check["name"] not in caught
    ]
    if all(expected.values()):
        problems.append("no outcome passes every check")
    if asker is None:
        notes = [f"not asked, which --ask does: {name!r}" for name in sorted(asked)]
    else:
        cost = sum(outcome.cost for outcome in tested)
        notes = [f"asking about {len(names)} outcomes cost ${cost:.3f}"]
    return Report(problems, notes)


def main(arguments: list[str]) -> int:
    """Tests each fixture, prints a line for each, and returns the exit code."""
    fixtures = [each for each in arguments if each != "--ask"]
    if not fixtures or any(each.startswith("-") for each in fixtures):
        print(__doc__, file=sys.stderr)
        return 2
    ask = ask_harness if "--ask" in arguments else None
    code = 0
    for fixture in (Path(name).resolve() for name in fixtures):
        report = test_fixture(fixture, ask)
        print(f"{fixture.name}: {'FAILED' if report.problems else 'ok'}")
        for line in report.problems + report.notes:
            print(f"  {line}")
        code = 1 if report.problems else code
    return code


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
