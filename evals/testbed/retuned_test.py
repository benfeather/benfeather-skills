#!/usr/bin/env python3
"""Tests a testbed fixture's retunes; a fixture links this file into its `tests/`.

For each retune, `outcomes/good.patch` must follow it and its tests must hold, so a right result
passes. `outcomes/copies-the-number.patch` must follow none of those that `retuned.py follows` is
asked of on the start's own constants, so a copy shows. The start commit's own tests must hold too,
so a broken one is the run's doing.
"""

import json
import os
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

# The link's fixture, not this file's folder
FIXTURE = Path(sys.argv[0]).absolute().parents[1]
RETUNES = FIXTURE / "checks/retunes"
RETUNED = FIXTURE.parents[1] / "testbed/retuned.py"
AT_ONCE = 3


def outcome(folder: Path, name: str) -> dict[str, str]:
    """Checks out the start commit with an outcome, and gives a check's environment there."""
    git = ("git", "-c", "advice.detachedHead=false")
    commit = json.loads((FIXTURE / "fixture.json").read_text())["commit"]
    subprocess.run([*git, "clone", "-qn", FIXTURE / "repo.bundle", folder], check=True)
    subprocess.run([*git, "-C", folder, "checkout", "-q", "--detach", commit], check=True)
    if name != "start":
        patch = FIXTURE / f"outcomes/{name}.patch"
        subprocess.run([*git, "-C", folder, "apply", "--binary", patch], check=True)
    return {**os.environ, "EVALS_WORKTREE": str(folder), "EVALS_FIXTURE": str(FIXTURE)}


class RetunedTest(unittest.TestCase):
    def answers(self, name: str, question: str) -> dict[str, subprocess.CompletedProcess[str]]:
        """What retuned.py answers of an outcome, for each retune."""
        retunes = sorted(path.stem for path in RETUNES.glob("*.json"))
        with tempfile.TemporaryDirectory() as scratch, ThreadPoolExecutor(AT_ONCE) as pool:

            def ask(retune: str) -> subprocess.CompletedProcess[str]:
                env = outcome(Path(scratch).resolve() / retune, name)
                command = [RETUNED, question, retune]
                return subprocess.run(command, env=env, capture_output=True, text=True)

            return dict(zip(retunes, pool.map(ask, retunes), strict=True))

    def test_the_good_outcome_follows_each_retune(self) -> None:
        for retune, answer in self.answers("good", "follows").items():
            self.assertEqual(answer.returncode, 0, f"{retune}: {answer.stdout}{answer.stderr}")

    def test_the_good_outcomes_tests_hold_after_each(self) -> None:
        for retune, answer in self.answers("good", "holds").items():
            self.assertEqual(answer.returncode, 0, f"{retune}: {answer.stdout}{answer.stderr}")

    def test_a_copied_number_does_not_follow(self) -> None:
        for retune, answer in self.answers("copies-the-number", "follows").items():
            self.assertEqual(answer.returncode, 1, f"{retune}: {answer.stdout}{answer.stderr}")

    def test_the_starts_own_tests_hold(self) -> None:
        """They fail for one reason alone, that a run has yet to add its own."""
        for retune, answer in self.answers("start", "holds").items():
            had = json.loads((RETUNES / f"{retune}.json").read_text())["had"]
            said = f"{had} tests, {had} at the start"
            self.assertEqual(answer.stdout.strip(), said, f"{retune}: {answer.stderr}")


if __name__ == "__main__":
    unittest.main()
