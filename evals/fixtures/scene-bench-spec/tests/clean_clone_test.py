"""Tests that a run's clone holds none of this repo's skills and can't reach the finished work."""

import json
import re
import subprocess
import tempfile
import unittest
from pathlib import Path

FIXTURE = Path(__file__).parent.parent
BEFORE_WORK = "8b6f10a3e67f8e65652716fabef7928ef10f739a"
FINISHED_WORK = "263d48a6b59242fc6cc6e824dbc367a7982afb2b"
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
        bundle = str(FIXTURE / "repo.bundle")
        git(FIXTURE, "clone", "--quiet", "--no-checkout", bundle, str(cls.clone))
        commit = json.loads((FIXTURE / "fixture.json").read_text())["commit"]
        git(cls.clone, "checkout", "--quiet", "--detach", commit)
        cls.held = git(cls.clone, "grep", "-h", "-I", "-e", "", "HEAD")

    def test_holds_no_agent_instructions(self) -> None:
        paths = git(self.clone, "ls-files").splitlines()
        self.assertGreater(len(paths), 100)
        self.assertEqual([path for path in paths if INSTRUCTIONS.search(path)], [])

    def test_repeats_no_line_of_a_skill(self) -> None:
        listed = git(FIXTURE, "ls-tree", "-r", "--name-only", "--full-tree", BEFORE_WORK)
        instructions = [
            path
            for path in listed.splitlines()
            if path.endswith(".md") and INSTRUCTIONS.search(path)
        ]
        self.assertTrue(any(path.startswith("skills/") for path in instructions))
        texts = (git(FIXTURE, "show", f"{BEFORE_WORK}:{path}") for path in instructions)
        skill_lines = set[str]().union(*map(long_lines, texts))
        self.assertEqual(skill_lines & long_lines(self.held), set())

    def test_has_one_commit_and_not_the_finished_work(self) -> None:
        self.assertEqual(git(self.clone, "rev-list", "--all", "--count").strip(), "1")
        self.assertEqual(git(self.clone, "fsck", "--unreachable", "--no-reflogs").strip(), "")
        with self.assertRaises(subprocess.CalledProcessError):
            git(self.clone, "cat-file", "-e", FINISHED_WORK)

    def test_holds_no_file_or_mention_of_the_finished_work(self) -> None:
        work = ("--name-only", "--diff-filter=A", BEFORE_WORK, FINISHED_WORK)
        added = set(git(FIXTURE, "diff", *work).splitlines())
        self.assertTrue(added)
        self.assertEqual(added & {*git(self.clone, "ls-files").splitlines()}, set())
        self.assertNotIn("scene bench", self.held.lower())


if __name__ == "__main__":
    unittest.main()
