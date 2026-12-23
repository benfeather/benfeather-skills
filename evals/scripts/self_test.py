#!/usr/bin/env python3
"""Tests a fixture against prepared outcomes, with no agent and no credential.

Usage: self_test.py <fixture folder>...

For each fixture: `build-repo.sh` must rebuild the commit `fixture.json` pins, which `repo.bundle`
must hold; then each diff in `outcomes/` is applied to a clone at that commit, the fixture's checks
run there as the harness runs them, and the ones that fail must be exactly those `outcomes.json`
lists for that diff. Every check must fail for at least one outcome, and one outcome must pass all.
"""

import json
import os
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

# Outcomes tested side by side, each in a clone of its own: some checks mostly wait on a clock.
AT_ONCE = 4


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


def failing_checks(fixture: Path, spec: dict[str, Any], outcome: Path) -> dict[str, str]:
    """The checks an outcome fails, each with what it printed."""
    with tempfile.TemporaryDirectory(prefix="evals-self-test-") as scratch:
        clone = Path(scratch).resolve() / "repo"
        run("git", "clone", "--quiet", "--no-checkout", fixture / spec["repo"], clone)
        run("git", "-C", clone, "checkout", "--quiet", "--detach", spec["commit"])
        if outcome.stat().st_size > 0:
            run("git", "-C", clone, "apply", "--binary", outcome)
        env = {**os.environ, "EVALS_WORKTREE": str(clone), "EVALS_FIXTURE": str(fixture)}
        failed: dict[str, str] = {}
        for check in spec["checks"]:
            result = subprocess.run(
                ["sh", "-c", check["run"]], cwd=clone, env=env, capture_output=True, text=True
            )
            if result.returncode != 0:
                failed[check["name"]] = result.stdout + result.stderr
        return failed


def problems_in(fixture: Path) -> list[str]:
    """Everything wrong with a fixture; empty when its self-test passes."""
    spec = json.loads((fixture / "fixture.json").read_text())
    expected: dict[str, list[str]] = json.loads((fixture / "outcomes.json").read_text())
    problems = bundle_problems(fixture, spec["commit"])
    if problems:
        return problems
    unlisted = {path.name for path in (fixture / "outcomes").iterdir()} ^ expected.keys()
    problems += [f"{name} is not in both outcomes/ and outcomes.json" for name in sorted(unlisted)]
    names = sorted(expected.keys() - unlisted)
    with ThreadPoolExecutor(AT_ONCE) as pool:
        outcomes = pool.map(
            lambda name: failing_checks(fixture, spec, fixture / "outcomes" / name), names
        )
    for name, failed in zip(names, outcomes, strict=True):
        if failed.keys() != set(expected[name]):
            problems.append(f"{name} should fail {expected[name]}, but fails {list(failed)}")
            problems += [f"  {check}: {output.strip()}" for check, output in failed.items()]
    caught = {check for failures in expected.values() for check in failures}
    problems += [
        f"no outcome fails the check {check['name']!r}"
        for check in spec["checks"]
        if check["name"] not in caught
    ]
    if all(expected.values()):
        problems.append("no outcome passes every check")
    return problems


def main(fixtures: list[str]) -> int:
    """Tests each fixture, prints a line for each, and returns the exit code."""
    if not fixtures:
        print(__doc__, file=sys.stderr)
        return 2
    code = 0
    for fixture in (Path(name).resolve() for name in fixtures):
        problems = problems_in(fixture)
        print(f"{fixture.name}: {'FAILED' if problems else 'ok'}")
        for problem in problems:
            print(f"  {problem}")
            code = 1
    return code


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
