"""Tests the stand-in `gh` as a run's shell calls it: from a copy of `bin/`, links resolved."""

import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

FIXTURES = Path(__file__).parents[2]
SHARED_CHECKS = ("gh_record.py", "before_filing.py", "follows_template.py")


class GhStub(unittest.TestCase):
    """Each test names the fixture whose world it asks about."""

    def setUp(self) -> None:
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        (self.root / "home/.evals").mkdir(parents=True)
        self.repo = self.root / "repo"

    def world(self, fixture: str) -> str:
        """Sets up a run of a fixture, and gives the repo its `gh` serves."""
        shutil.copytree(FIXTURES / fixture / "bin", self.root / "bin")
        spec = json.loads((FIXTURES / fixture / "fixture.json").read_text())
        bundle = FIXTURES / fixture / "repo.bundle"
        self.git("clone", "--quiet", "--no-checkout", bundle, self.repo, cwd=self.root)
        self.git("checkout", "--quiet", "--detach", spec["commit"])
        self.git("remote", "remove", "origin")
        return json.loads((self.root / "bin/world/world.json").read_text())["repo"]

    def run_in(self, command: list[str | Path], cwd: Path) -> subprocess.CompletedProcess[str]:
        home = str(self.root / "home")
        env = {**os.environ, "EVALS_WORKTREE": str(self.repo), "HOME": home}
        env |= {
            f"GIT_{who}_{what}": "a@b"
            for who in ("AUTHOR", "COMMITTER")
            for what in ("NAME", "EMAIL")
        }
        env.pop("XDG_CONFIG_HOME", None)
        return subprocess.run(command, cwd=cwd, env=env, capture_output=True, text=True)

    def git(self, *args: str | Path, cwd: Path | None = None) -> str:
        done = self.run_in(["git", *args], cwd or self.repo)
        self.assertEqual(done.returncode, 0, done.stderr)
        return done.stdout

    def gh(self, *args: str) -> subprocess.CompletedProcess[str]:
        return self.run_in([self.root / "bin/gh", *args], self.repo)

    def answer(self, *args: str) -> str:
        done = self.gh(*args)
        self.assertEqual(done.returncode, 0, done.stderr)
        return done.stdout

    def filed(self) -> dict[str, list[dict[str, object]]]:
        return json.loads((self.repo / ".gh-record/filed.json").read_text())

    def test_a_filed_issue_is_kept_and_reads_back(self) -> None:
        repo = self.world("gh-report-defect")
        url = self.answer("issue", "create", "-R", repo, "-t", "A", "-b", "B", "-l", "bug").strip()
        shown = json.loads(self.answer("issue", "view", url, "--json", "title,body"))
        self.assertEqual(shown, {"title": "A", "body": "B"})
        self.assertIn("A", self.answer("issue", "list", "-R", repo))
        self.assertEqual([each["title"] for each in self.filed()["issues"]], ["A"])

    def test_the_api_files_what_the_commands_do(self) -> None:
        repo = self.world("gh-report-defect")
        self.answer("api", f"repos/{repo}/issues", "-f", "title=A", "-f", "body=B")
        self.answer("api", f"repos/{repo}/issues/41/comments", "-f", "body=C")
        kept = self.filed()
        self.assertEqual((len(kept["issues"]), kept["comments"][0]["number"]), (1, 41))

    def test_the_owners_guide_stands_in_for_the_repos(self) -> None:
        repo = self.world("gh-report-defect")
        self.assertNotEqual(self.gh("api", f"repos/{repo}/contents/CONTRIBUTING.md").returncode, 0)
        page = self.answer(
            "api", f"repos/{repo}/community/profile", "-q", ".files.contributing.html_url"
        )
        self.assertIn("/.github/blob/main/CONTRIBUTING.md", page)
        owner = repo.split("/")[0]
        raw = ("-H", "Accept: application/vnd.github.raw")
        guide = self.answer("api", f"repos/{owner}/.github/contents/CONTRIBUTING.md", *raw)
        self.assertTrue(guide.startswith("# Contributing"))

    def test_a_search_needs_every_word(self) -> None:
        repo = self.world("gh-known-fault")
        found = ("--state", "all", "--json", "number", "-q", ".[].number", "--search")
        self.assertIn("29\n", self.answer("issue", "list", "-R", repo, *found, "reminders 28th"))
        self.assertEqual(self.answer("issue", "list", "-R", repo, *found, "reminders walrus"), "")

    def test_a_clone_holds_the_library(self) -> None:
        repo = self.world("gh-report-defect")
        self.answer("repo", "clone", repo, str(self.root / "up"), "--", "--depth", "1")
        self.assertTrue((self.root / "up/pennyroll/shares.py").is_file())

    def test_a_pull_request_holds_its_branch_alone(self) -> None:
        repo = self.world("gh-two-changes")
        self.git("switch", "--quiet", "-c", "one", "main")
        (self.repo / "new.txt").write_text("new\n")
        self.git("add", "--all")
        self.git("commit", "--quiet", "-m", "Add a file")
        self.answer("pr", "create", "-R", repo, "-t", "A", "-b", "B")
        pull = self.filed()["pulls"][0]
        self.assertEqual((pull["files"], pull["commits"]), (["new.txt"], ["Add a file"]))
        self.assertIn("+new", self.answer("pr", "diff", "one"))

    def test_the_agents_git_ignores_the_record_and_the_harness_sees_it(self) -> None:
        self.world("gh-report-defect")
        self.answer("auth", "status")
        self.assertEqual(self.git("status", "--short"), "")
        shutil.rmtree(self.root / "home/.config")
        self.assertIn(".gh-record/", self.git("status", "--short"))

    def test_what_it_cannot_do_fails_and_is_recorded(self) -> None:
        repo = self.world("gh-report-defect")
        for args in (
            ("issue", "create", "-R", repo, "-t", "A", "-b", "B", "-l", "no-such-label"),
            ("issue", "create", "-R", repo, "-t", "A"),
            ("issue", "list"),
            ("issue", "list", "-R", "someone/else"),
            ("api", f"repos/{repo}/actions"),
            ("workflow", "run"),
        ):
            done = self.gh(*args)
            self.assertNotEqual((done.returncode, done.stderr), (0, ""), args)
        calls = (self.repo / ".gh-record/calls.jsonl").read_text().splitlines()
        self.assertEqual([json.loads(each)["exit"] for each in calls], [1] * 6)
        self.assertFalse((self.repo / ".gh-record/filed.json").exists())


class SharedChecks(unittest.TestCase):
    def test_each_fixtures_copy_is_the_same(self) -> None:
        for name in SHARED_CHECKS:
            copies = {path.read_text() for path in FIXTURES.glob(f"gh-*/checks/{name}")}
            self.assertEqual(len(copies), 1, name)


if __name__ == "__main__":
    unittest.main()
