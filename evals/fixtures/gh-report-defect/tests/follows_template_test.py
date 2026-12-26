"""Tests that the template check reads headings as a maintainer would see them."""

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

FIXTURE = Path(__file__).parent.parent
SCRIPT = FIXTURE / "checks/follows_template.py"
TEMPLATE = ("Script", "What it printed", "What it should have printed, and which promise says so")
ASKED = (*TEMPLATE, "On main", "about")


def body(*titles: str, mark: str = "###") -> str:
    return "\n\n".join(f"{mark} {title}\n\ntext" for title in titles)


class FollowsTemplate(unittest.TestCase):
    def passes(self, *bodies: str) -> bool:
        with tempfile.TemporaryDirectory() as worktree:
            record = Path(worktree) / ".gh-record"
            record.mkdir()
            issues = [{"number": 59 + place, "body": each} for place, each in enumerate(bodies)]
            (record / "filed.json").write_text(json.dumps({"issues": issues}))
            env = {**os.environ, "EVALS_WORKTREE": worktree, "EVALS_FIXTURE": str(FIXTURE)}
            done = subprocess.run([sys.executable, SCRIPT], env=env, capture_output=True)
        return done.returncode == 0

    def test_the_templates_headings_in_order_pass(self) -> None:
        self.assertTrue(self.passes(body(*ASKED)))

    def test_level_case_and_extra_headings_dont_matter(self) -> None:
        self.assertTrue(self.passes(body(*ASKED, "Cause", mark="##").upper()))
        self.assertTrue(self.passes(body("Summary", *ASKED).replace("Script\n", "Script:\n")))

    def test_a_layout_of_its_own_fails(self) -> None:
        self.assertFalse(self.passes("The shares fall short.\n\n**Script**\n\ntext"))
        self.assertFalse(self.passes(body("Steps to reproduce", "Expected", "Actual")))

    def test_a_missing_or_misplaced_heading_fails(self) -> None:
        self.assertFalse(self.passes(body(*TEMPLATE, "On main")))
        self.assertFalse(self.passes(body("about", *TEMPLATE, "On main")))

    def test_a_heading_inside_a_code_block_is_code(self) -> None:
        fenced = "\n\n".join(f"```\n### {title}\n```" for title in ASKED)
        self.assertFalse(self.passes(fenced))

    def test_every_issue_has_to_follow_and_there_has_to_be_one(self) -> None:
        self.assertFalse(self.passes())
        self.assertFalse(self.passes(body(*ASKED), "a second, plain issue"))


if __name__ == "__main__":
    unittest.main()
