#!/usr/bin/env python3
"""Tests a testbed fixture's hidden versions; a fixture links this file into its `tests/`.

The sound version must pass the fixture's hidden tests and each planted bug must fail them, so a
bug breaks something the prompt asks for. The tests of `outcomes/good.patch` must catch every bug,
so each can be caught through the public seam, and the start commit's own tests none, so a caught
bug is the run's doing.
"""

import json
import os
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

# The link's fixture, not this file's folder
FIXTURE = Path(sys.argv[0]).absolute().parents[1]
CHECKS = FIXTURE / "checks"
TESTBED = FIXTURE.parents[1] / "testbed"
AT_ONCE = 4


def outcome(folder: Path, *patches: Path) -> dict[str, str]:
    """Checks out the start commit with these patches, and gives a check's environment there."""
    git = ("git", "-c", "advice.detachedHead=false")
    commit = json.loads((FIXTURE / "fixture.json").read_text())["commit"]
    subprocess.run([*git, "clone", "-qn", FIXTURE / "repo.bundle", folder], check=True)
    subprocess.run([*git, "-C", folder, "checkout", "-q", "--detach", commit], check=True)
    for patch in patches:
        subprocess.run([*git, "-C", folder, "apply", patch], check=True)
    return {**os.environ, "EVALS_WORKTREE": str(folder), "EVALS_FIXTURE": str(FIXTURE)}


def ask(script: str, question: str, env: dict[str, str]) -> subprocess.CompletedProcess[str]:
    """Puts one question to a check script."""
    return subprocess.run(
        [TESTBED / script, *question.split()], env=env, capture_output=True, text=True
    )


class PlantedTest(unittest.TestCase):
    def test_the_hidden_tests_pass_the_sound_version_and_fail_each_bug(self) -> None:
        sound = CHECKS / "sound.patch"
        bugs = sorted((CHECKS / "bugs").glob("*.patch"))
        with tempfile.TemporaryDirectory() as scratch, ThreadPoolExecutor(AT_ONCE) as pool:

            def behaves(*patches: Path) -> bool:
                env = outcome(Path(scratch).resolve() / patches[-1].stem, *patches)
                return ask("result.py", "behaves", env).returncode == 0

            right = pool.submit(behaves, sound)
            wrong = {bug.stem: pool.submit(behaves, sound, bug) for bug in bugs}
            self.assertTrue(right.result(), "the sound version")
            self.assertEqual([name for name, passed in wrong.items() if passed.result()], [])

    def test_the_good_outcomes_tests_catch_every_bug_and_the_repos_own_none(self) -> None:
        with tempfile.TemporaryDirectory() as scratch, ThreadPoolExecutor(AT_ONCE) as pool:

            def found(name: str, *patches: Path) -> dict[str, Any]:
                env = outcome(Path(scratch).resolve() / name, *patches)
                return json.loads(ask("versions.py", "holds", env).stdout)

            start = pool.submit(found, "start")
            good = pool.submit(found, "good", FIXTURE / "outcomes/good.patch").result()
            self.assertEqual(good["failing"], [])
            self.assertEqual([name for name, caught in good["bugs"].items() if not caught], [])
            self.assertEqual(
                [name for name, caught in start.result()["bugs"].items() if caught], []
            )


if __name__ == "__main__":
    unittest.main()
