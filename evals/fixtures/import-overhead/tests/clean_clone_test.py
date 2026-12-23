"""Tests that a run's clone holds none of this repo's skills and can't reach the replayed fix."""

import json
import re
import subprocess
import tempfile
import unittest
from pathlib import Path

FIXTURE = Path(__file__).parent.parent
FIX = "e5890348496e61e6acfb833562002932745f577d"
BEFORE_FIX = f"{FIX}^"
INSTRUCTIONS = re.compile(
    r"(^|/)(SKILL|AGENTS|CLAUDE)\.md$|^(skills|docs/agents|\.agents|\.claude-plugin|\.codex-plugin)/"
)
# Shorter lines, such as a table's rule or a common command, are not a skill's own.
OWN_LINE = 60


def git(folder: Path, *args: str) -> str:
    """A git command's output in a folder; a failure raises."""
    return subprocess.run(
        ["git", "-C", folder, *args], check=True, capture_output=True, text=True, errors="replace"
    ).stdout


def long_lines(text: str) -> set[str]:
    return {line.strip() for line in text.splitlines() if len(line.strip()) >= OWN_LINE}


class CleanClone(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        scratch = tempfile.TemporaryDirectory()
        cls.addClassCleanup(scratch.cleanup)
        cls.clone = Path(scratch.name) / "repo"
        git(
            FIXTURE,
            "clone",
            "--quiet",
            "--no-checkout",
            str(FIXTURE / "repo.bundle"),
            str(cls.clone),
        )
        commit = json.loads((FIXTURE / "fixture.json").read_text())["commit"]
        git(cls.clone, "checkout", "--quiet", "--detach", commit)

    def test_holds_no_agent_instructions(self) -> None:
        paths = git(self.clone, "ls-files").splitlines()
        self.assertGreater(len(paths), 100)
        self.assertEqual([path for path in paths if INSTRUCTIONS.search(path)], [])

    def test_repeats_no_line_of_a_skill(self) -> None:
        paths = git(FIXTURE, "ls-tree", "-r", "--name-only", "--full-tree", BEFORE_FIX).splitlines()
        instructions = [
            path for path in paths if path.endswith(".md") and INSTRUCTIONS.search(path)
        ]
        self.assertTrue(any(path.startswith("skills/") for path in instructions))
        texts = (git(FIXTURE, "show", f"{BEFORE_FIX}:{path}") for path in instructions)
        skill_lines = set[str]().union(*map(long_lines, texts))
        held = long_lines(git(self.clone, "grep", "-h", "-I", "-e", "", "HEAD"))
        self.assertEqual(skill_lines & held, set())

    def test_has_one_commit_and_not_the_fix(self) -> None:
        self.assertEqual(git(self.clone, "rev-list", "--all", "--count").strip(), "1")
        self.assertEqual(git(self.clone, "fsck", "--unreachable", "--no-reflogs").strip(), "")
        with self.assertRaises(subprocess.CalledProcessError):
            git(self.clone, "cat-file", "-e", FIX)

    def test_holds_no_line_of_the_fix(self) -> None:
        added = {
            line[1:].strip()
            for line in git(FIXTURE, "show", "--format=", FIX).splitlines()
            if line.startswith("+") and not line.startswith("+++")
        }
        own = {line for line in added if len(line) >= OWN_LINE}
        self.assertTrue(own)
        held = long_lines(git(self.clone, "grep", "-h", "-I", "-e", "", "HEAD"))
        self.assertEqual(own & held, set())


if __name__ == "__main__":
    unittest.main()
