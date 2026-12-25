"""Tests the self-test's asked checks on a small fixture, with a stand-in for the grader."""

import json
import tempfile
import unittest
from pathlib import Path
from typing import Any

from self_test import run, test_fixture

BUNDLE = Path(__file__).parent / "bundle-synthetic.sh"
SAYS_WHY = "the reply says why"
HAS_REPLY = "there is a reply"


def reply(text: str) -> str:
    """The diff of a run that left this one-line reply."""
    return (
        "diff --git a/REPLY.md b/REPLY.md\nnew file mode 100644\n"
        f"--- /dev/null\n+++ b/REPLY.md\n@@ -0,0 +1 @@\n+{text}\n"
    )


class AskedChecks(unittest.TestCase):
    """A fixture with a command check and an asked one."""

    def setUp(self) -> None:
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.fixture = Path(scratch.name) / "says-why"
        (self.fixture / "repo").mkdir(parents=True)
        (self.fixture / "repo/README.md").write_text("A repo.\n")
        build = self.fixture / "build-repo.sh"
        build.write_text(
            '#!/usr/bin/env bash\nhere=$(dirname "$0")\n'
            f'exec {BUNDLE} "$here/repo" "${{1:-$here/repo.bundle}}"\n'
        )
        build.chmod(0o755)
        spec = {
            "repo": "repo.bundle",
            "commit": run(build),
            "checks": [
                {"name": HAS_REPLY, "run": "test -e REPLY.md"},
                {"name": SAYS_WHY, "of": "REPLY.md", "ask": ["Does it say why?"]},
            ],
        }
        (self.fixture / "fixture.json").write_text(json.dumps(spec))
        (self.fixture / "outcomes").mkdir()
        self.outcomes({"good": reply("Because."), "silent": reply("Done."), "nothing": ""})
        self.expect({"good": [], "silent": [SAYS_WHY], "nothing": [HAS_REPLY, SAYS_WHY]})

    def outcomes(self, patches: dict[str, str]) -> None:
        for name, patch in patches.items():
            (self.fixture / f"outcomes/{name}.patch").write_text(patch)

    def expect(self, failures: dict[str, list[str]]) -> None:
        listed = {f"{name}.patch": checks for name, checks in failures.items()}
        (self.fixture / "outcomes.json").write_text(json.dumps(listed))

    def ask(self, _: Path, clone: Path) -> list[dict[str, Any]]:
        """Answers as a grader that reads the reply for a "because", for a quarter of a dollar."""
        path = clone / "REPLY.md"
        if not path.exists():
            return [{"name": SAYS_WHY, "passed": False, "costUsd": 0, "answers": []}]
        says = "Because" in path.read_text()
        split = {"yes": 2, "no": 0} if says else {"yes": 0, "no": 2}
        answers = [{"question": "Does it say why?", **split}]
        return [{"name": SAYS_WHY, "passed": says, "costUsd": 0.25, "answers": answers}]

    def test_asks_about_each_outcome_and_says_what_it_cost(self) -> None:
        report = test_fixture(self.fixture, self.ask)
        self.assertEqual(report.problems, [])
        self.assertIn("$0.500", "\n".join(report.notes))

    def test_names_the_question_when_an_answer_is_not_the_one_expected(self) -> None:
        self.expect({"good": [], "silent": [], "nothing": [HAS_REPLY, SAYS_WHY]})
        problems = "\n".join(test_fixture(self.fixture, self.ask).problems)
        self.assertIn("silent.patch", problems)
        self.assertIn("Does it say why?", problems)

    def test_says_which_checks_it_left_out_with_nobody_to_ask(self) -> None:
        report = test_fixture(self.fixture, None)
        self.assertEqual(report.problems, [])
        self.assertIn(SAYS_WHY, "\n".join(report.notes))

    def test_still_wants_an_outcome_that_fails_an_asked_check(self) -> None:
        self.expect({"good": [], "silent": [], "nothing": [HAS_REPLY]})
        problems = "\n".join(test_fixture(self.fixture, None).problems)
        self.assertIn(SAYS_WHY, problems)


if __name__ == "__main__":
    unittest.main()
