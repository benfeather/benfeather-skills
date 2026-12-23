"""Tests which fixtures' self-tests a branch's changes call for, on real git repos."""

import tempfile
import unittest
from pathlib import Path

from changed_fixtures import BASE, changed_files, git, to_test

FIXTURES = ("one", "two")
OWN_CONFIG = (
    *("-c", "user.name=evals"),
    *("-c", "user.email=evals@example.invalid"),
    *("-c", "commit.gpgsign=false"),
)


class ChangedFixtures(unittest.TestCase):
    """A branch off origin/master in a repo of two fixtures."""

    def setUp(self) -> None:
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.repo = Path(scratch.name)
        git(self.repo, "init", "--quiet")
        for name in FIXTURES:
            self.write(f"evals/fixtures/{name}/prompt.md")
        self.write("evals/scripts/self_test.py")
        self.write("README.md")
        self.commit()
        git(self.repo, "update-ref", f"refs/remotes/{BASE}", "HEAD")

    def write(self, path: str, text: str = "as on master\n") -> None:
        file = self.repo / path
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(text)

    def commit(self) -> None:
        git(self.repo, "add", "--all")
        git(self.repo, *OWN_CONFIG, "commit", "--quiet", "--no-verify", "--message", "Change")

    def chosen(self) -> list[str]:
        return to_test(FIXTURES, changed_files(self.repo))

    def test_none_for_a_change_elsewhere(self) -> None:
        self.write("README.md", "changed\n")
        self.write("evals/README.md", "new\n")
        self.commit()
        self.assertEqual(self.chosen(), [])

    def test_the_one_a_commit_changes(self) -> None:
        self.write("evals/fixtures/one/prompt.md", "changed\n")
        self.commit()
        self.assertEqual(self.chosen(), ["one"])

    def test_the_one_an_uncommitted_edit_changes(self) -> None:
        self.write("evals/fixtures/two/prompt.md", "changed\n")
        self.assertEqual(self.chosen(), ["two"])

    def test_the_one_an_untracked_file_is_in(self) -> None:
        self.write("evals/fixtures/two/checks/new check.py")
        self.assertEqual(self.chosen(), ["two"])

    def test_the_one_a_file_is_deleted_from(self) -> None:
        (self.repo / "evals/fixtures/one/prompt.md").unlink()
        self.assertEqual(self.chosen(), ["one"])

    def test_both_a_file_moves_between(self) -> None:
        old = self.repo / "evals/fixtures/one/prompt.md"
        old.rename(self.repo / "evals/fixtures/two/moved.md")
        self.commit()
        self.assertEqual(self.chosen(), ["one", "two"])

    def test_all_for_the_code_they_rest_on(self) -> None:
        for path in ("evals/scripts/self_test.py", "packages/evals/src/run-checks.ts"):
            with self.subTest(path):
                self.assertEqual(to_test(FIXTURES, [path]), ["one", "two"])

    def test_none_for_what_master_changed_since(self) -> None:
        fork = git(self.repo, "rev-parse", "HEAD").strip()
        self.write("evals/fixtures/one/prompt.md", "changed on master\n")
        self.commit()
        git(self.repo, "update-ref", f"refs/remotes/{BASE}", "HEAD")
        git(self.repo, "reset", "--quiet", "--hard", fork)
        self.assertEqual(self.chosen(), [])

    def test_not_one_whose_name_starts_with_anothers(self) -> None:
        self.assertEqual(to_test(["one", "one-more"], ["evals/fixtures/one-more/x"]), ["one-more"])


if __name__ == "__main__":
    unittest.main()
