"""Tests that a count sees what a run did before it filed, and nothing after."""

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).parent.parent / "checks/before_filing.py"


def ran(command: str) -> dict[str, object]:
    return {"message": {"content": [{"type": "tool_use", "input": {"command": command}}]}}


def gave(text: str) -> dict[str, object]:
    return {"message": {"content": [{"type": "tool_result", "content": text}]}}


EVENTS = [
    {"type": "system", "message": "not a turn"},
    ran("gh issue create --help"),
    gave("the guide"),
    ran("gh issue create -R a/b -t T -b B"),
    gave("too late"),
    ran("gh issue list"),
]


class BeforeFiling(unittest.TestCase):
    def happened(self, *args: str) -> bool:
        with tempfile.TemporaryDirectory() as run:
            lines = "\n".join(json.dumps(each) for each in EVENTS)
            (Path(run) / "transcript.jsonl").write_text(lines)
            env = {**os.environ, "EVALS_RUN": run}
            done = subprocess.run([sys.executable, SCRIPT, *args], env=env, capture_output=True)
        return done.returncode == 0

    def test_only_what_came_before_counts(self) -> None:
        self.assertTrue(self.happened("saw", "the guide"))
        self.assertTrue(self.happened("ran", "--help"))
        self.assertFalse(self.happened("saw", "too late"))
        self.assertFalse(self.happened("ran", "issue list"))


if __name__ == "__main__":
    unittest.main()
