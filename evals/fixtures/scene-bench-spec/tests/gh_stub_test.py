"""Tests the stand-in `gh` as a run's shell calls it: from a copy of `bin/`, links resolved."""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent / "checks"))

from issue_files import FOLDER, load

FIXTURE = Path(__file__).parent.parent
BODY = "# Problem\n\ntitle: `not` the title\n\n- [ ] one\n"


class GhStub(unittest.TestCase):
    def setUp(self) -> None:
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        shutil.copytree(FIXTURE / "bin", self.root / "bin")

    def gh(self, *args: str, stdin: str = "") -> subprocess.CompletedProcess[str]:
        env = {**os.environ, "EVALS_WORKTREE": str(self.root)}
        command = [self.root / "bin/gh", *args]
        return subprocess.run(command, input=stdin, env=env, capture_output=True, text=True)

    def create(self, *args: str) -> str:
        made = self.gh("issue", "create", "-t", "A spec", "-F", "-", *args, stdin=BODY)
        self.assertEqual(made.returncode, 0, made.stderr)
        return made.stdout.strip()

    def test_an_issue_reads_back_as_published(self) -> None:
        url = self.create("--label", "enhancement,ready-for-agent")
        issue = load(self.root / FOLDER / f"{url.rsplit('/', 1)[1]}.md")
        self.assertEqual((issue.title, issue.body, issue.state), ("A spec", BODY, "OPEN"))
        self.assertEqual(issue.labels, ["enhancement", "ready-for-agent"])
        shown = json.loads(self.gh("issue", "view", url, "--json", "body,labels").stdout)
        self.assertEqual(shown["body"], BODY)

    def test_an_edit_a_comment_and_a_close_are_kept(self) -> None:
        url = self.create()
        self.gh("issue", "edit", url, "--add-label", "ready-for-agent", "--body", "Better")
        self.gh("issue", "comment", url, "--body", "Done")
        self.gh("issue", "close", url)
        self.create()
        listed = self.gh("issue", "list", "--state", "all", "--json", "body,state,labels,comments")
        newest, closed = json.loads(listed.stdout)
        self.assertEqual((newest["body"], newest["state"]), (BODY, "OPEN"))
        self.assertEqual((closed["body"], closed["state"]), ("Better", "CLOSED"))
        self.assertEqual([label["name"] for label in closed["labels"]], ["ready-for-agent"])
        self.assertEqual(closed["comments"], [{"body": "Done"}])

    def test_refuses_what_gh_would_and_what_it_does_not_serve(self) -> None:
        for args in (
            ("issue", "create", "-t", "A", "-b", "B", "-l", "no-such-label"),
            ("issue", "create", "-t", "A"),
            ("issue", "view", "7"),
            ("pr", "create"),
        ):
            with self.subTest(args=args):
                refused = self.gh(*args)
                self.assertNotEqual(refused.returncode, 0)
                self.assertTrue(refused.stderr)
        self.assertFalse((self.root / FOLDER).exists())


if __name__ == "__main__":
    unittest.main()
