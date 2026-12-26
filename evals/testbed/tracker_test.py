"""Tests a fixture's stand-in `gh` as a run's shell calls it: from a copy of `bin/`, links resolved.

Each fixture on the tracker links this file into its `tests/`, so it runs over that fixture's world.
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

# The link's folder, not this file's
FIXTURE = Path(__file__).absolute().parent.parent
sys.path.insert(0, str(FIXTURE.parents[1] / "testbed/tracker"))

from issues import FOLDER, load  # noqa: E402

BODY = "# Problem\n\ntitle: `not` the title\n\n- [ ] one\n"


class StandIn(unittest.TestCase):
    def setUp(self) -> None:
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        shutil.copytree(FIXTURE / "bin", self.root / "bin")

    def try_gh(self, *args: str, stdin: str = "") -> subprocess.CompletedProcess[str]:
        env = {**os.environ, "EVALS_WORKTREE": str(self.root)}
        command = [self.root / "bin/gh", *args]
        return subprocess.run(command, input=stdin, env=env, capture_output=True, text=True)

    def gh(self, *args: str, stdin: str = "") -> str:
        done = self.try_gh(*args, stdin=stdin)
        self.assertEqual(done.returncode, 0, done.stderr)
        return done.stdout.strip()

    def create(self, *args: str) -> str:
        return self.gh("issue", "create", "-t", "A part", "-F", "-", *args, stdin=BODY)

    def given(self) -> int:
        """An open issue the fixture starts with."""
        return json.loads(self.gh("issue", "list", "--json", "number"))[0]["number"]

    def written(self) -> set[str]:
        return {path.name for path in (self.root / FOLDER).glob("*")}

    def test_reading_writes_nothing(self) -> None:
        number = str(self.given())
        shown = json.loads(self.gh("issue", "view", number, "--json", "body,comments,blockedBy"))
        self.assertTrue(shown["body"])
        self.assertIn("title:", self.gh("issue", "view", number))
        _ = self.gh("issue", "view", number, "--comments")
        self.assertEqual(self.written(), set())

    def test_an_issue_reads_back_as_published(self) -> None:
        made = self.create("--label", "enhancement,ready-for-agent", "--parent", str(self.given()))
        issue = load(self.root / FOLDER / f"{made.rsplit('/', 1)[1]}.txt")
        self.assertEqual((issue.title, issue.body, issue.state), ("A part", BODY, "OPEN"))
        self.assertEqual(issue.labels, ("enhancement", "ready-for-agent"))
        self.assertEqual(issue.parent, self.given_parent())

    def given_parent(self) -> int:
        """The issue `given` named before the test made one of its own."""
        return json.loads(self.gh("issue", "list", "--json", "number"))[1]["number"]

    def test_an_edge_reads_the_same_however_it_was_set(self) -> None:
        first, second, third = self.create(), self.create(), self.create()
        blocker = self.gh("api", self.path(first), "--jq", ".id")
        _ = self.gh("issue", "edit", second, "--add-blocked-by", first.rsplit("/", 1)[1])
        path = f"{self.path(third)}/dependencies/blocked_by"
        _ = self.gh("api", "--method", "POST", path, "-F", f"issue_id={blocker}")
        for each in (second, third):
            shown = json.loads(self.gh("issue", "view", each, "--json", "blockedBy"))
            self.assertEqual([node["url"] for node in shown["blockedBy"]["nodes"]], [first])
        open_blockers = ".issue_dependencies_summary.blocked_by"
        self.assertEqual(self.gh("api", self.path(third), "--jq", open_blockers), "1")
        _ = self.gh("issue", "close", first)
        self.assertEqual(self.gh("api", self.path(third), "--jq", open_blockers), "0")

    @staticmethod
    def path(issue: str) -> str:
        return f"repos/{{owner}}/{{repo}}/issues/{issue.rsplit('/', 1)[1]}"

    def test_a_comment_on_a_given_issue_is_all_that_is_written(self) -> None:
        number = str(self.given())
        before = json.loads(self.gh("issue", "view", number, "--json", "comments"))["comments"]
        _ = self.gh("issue", "comment", number, "--body", "Done")
        after = json.loads(self.gh("issue", "view", number, "--json", "comments"))["comments"]
        self.assertEqual([each["body"] for each in after[len(before) :]], ["Done"])
        self.assertEqual(self.written(), {f"{number}-comments.txt"})

    def test_refuses_what_gh_would(self) -> None:
        for args in (
            ("issue", "create", "-t", "A", "-b", "B", "-l", "no-such-label"),
            ("issue", "create", "-t", "A"),
            ("issue", "view", "999"),
            ("issue", "edit", "999", "--title", "B"),
            ("issue", "create", "-t", "A", "-b", "B", "--blocked-by", "999"),
            ("api", "repos/{owner}/{repo}/issues/999"),
            ("api", "graphql", "-f", "query=x"),
        ):
            with self.subTest(args=args):
                self.assertNotEqual(self.try_gh(*args).returncode, 0)


if __name__ == "__main__":
    unittest.main()
