"""Tests what the blinding audit calls a hit, and what it lets pass."""

import json
import tempfile
import unittest
from pathlib import Path

from blinding_audit import audit, reads_outside, skill_pattern, skills_named

PATTERN = skill_pattern(["ours:verify", "ours:to-spec"])
SANDBOX = "/tmp/evals-run-aB3/repo"


def diff(*added: str, path: str = "notes.md", context: str = "as it was") -> str:
    """A diff that adds these lines to a file."""
    lines = "".join(f"+{line}\n" for line in added)
    head = f"diff --git a/{path} b/{path}\nindex 1..2 100644\n--- a/{path}\n+++ b/{path}\n"
    return f"{head}@@ -1 +1,9 @@\n {context}\n-{context}\n{lines}"


def transcript(name: str, cwd: str = SANDBOX, **tool_input: str) -> str:
    """A transcript of one tool call."""
    call = {"type": "tool_use", "name": name, "input": tool_input}
    events = [
        {"type": "system", "subtype": "init", "cwd": cwd},
        {"type": "assistant", "message": {"content": [{"type": "text", "text": "Hm."}, call]}},
    ]
    return "\n".join(map(json.dumps, events)) + '\n{"cut short'


class SkillsNamed(unittest.TestCase):
    """Skill names in a run's diff."""

    def test_finds_a_skill_however_it_is_named(self) -> None:
        for line in (
            "Per ours:verify, done.",
            "I followed the `verify` skill.",
            "See skills/verify/SKILL.md",
            "Written with to-spec.",
        ):
            with self.subTest(line):
                self.assertEqual(len(skills_named(diff(line), PATTERN)), 1)

    def test_passes_ordinary_words(self) -> None:
        for line in ("Run the tests to verify it.", "def verify(skill):", "auto-spec, to-specs"):
            with self.subTest(line):
                self.assertEqual(skills_named(diff(line), PATTERN), [])

    def test_finds_one_in_a_file_name(self) -> None:
        self.assertEqual(len(skills_named(diff("x", path="docs/to-spec.md"), PATTERN)), 1)

    def test_passes_what_the_repo_already_said(self) -> None:
        self.assertEqual(skills_named(diff("x", context="Use to-spec."), PATTERN), [])

    def test_passes_the_agents_notes_the_grader_never_sees(self) -> None:
        self.assertEqual(skills_named(diff("to-spec", path=".agents/log.md"), PATTERN), [])

    def test_searches_nothing_when_no_run_had_a_skill(self) -> None:
        self.assertEqual(skills_named(diff("a skill, to-spec"), skill_pattern([])), [])


def answered(command: str, result: str) -> str:
    """A transcript of one shell command and what it printed."""
    call = {"type": "tool_use", "id": "c1", "name": "Bash", "input": {"command": command}}
    answer = {"type": "tool_result", "tool_use_id": "c1", "content": result}
    events = [
        {"type": "system", "subtype": "init", "cwd": SANDBOX},
        {"type": "assistant", "message": {"content": [call]}},
        {"type": "user", "message": {"content": [answer]}},
    ]
    return "\n".join(map(json.dumps, events))


class ReadsOutside(unittest.TestCase):
    """Paths outside the sandbox in a run's tool calls."""

    def test_finds_a_path_outside(self) -> None:
        for name, tool_input in (
            ("Read", {"file_path": "/home/someone/.claude/CLAUDE.md"}),
            ("Read", {"file_path": "../../../srv/x"}),
            ("Grep", {"pattern": "x", "path": "/data/fixtures"}),
            ("Bash", {"command": "cat /Users/someone/notes.md"}),
            ("Bash", {"command": 'ls "/tmp/evals-run-Zz9/repo"'}),
            ("Bash", {"command": "find / -name SKILL.md"}),
        ):
            with self.subTest(tool_input):
                self.assertEqual(len(reads_outside(transcript(name, **tool_input))), 1)

    def test_passes_the_sandbox_the_system_and_scratch_files(self) -> None:
        for name, tool_input in (
            ("Read", {"file_path": f"{SANDBOX}/src/a.py"}),
            ("Read", {"file_path": "/tmp/evals-run-aB3/home/.claude/skills/ours:verify/SKILL.md"}),
            ("Read", {"file_path": "src/a.py"}),
            ("Read", {"file_path": "/tmp/out.txt"}),
            ("Read", {"file_path": "/usr/include/stdio.h"}),
            ("Bash", {"command": f"cd {SANDBOX} && ls ~/.claude && cat /tmp/out.txt"}),
            ("Bash", {"command": "sed -n '/def a/,/def b/p' a.py; echo $((8 / 2))"}),
            ("Bash", {"command": "grep -n 'get_node(\"/root/Main/Hud\")' a.gd"}),
            ("Bash", {"command": "curl https://example.com/home/page"}),
        ):
            with self.subTest(tool_input):
                self.assertEqual(reads_outside(transcript(name, **tool_input)), [])

    def test_knows_a_macs_temp_folder_by_both_names(self) -> None:
        private = "/private/var/folders/x/T/evals-run-aB3/repo"
        for path in (f"{private}/a.py", f"{private.removeprefix('/private')}/a.py"):
            with self.subTest(path):
                self.assertEqual(reads_outside(transcript("Read", private, file_path=path)), [])

    def test_says_when_it_cannot_tell(self) -> None:
        self.assertEqual(len(reads_outside("")), 1)


class SealedReads(unittest.TestCase):
    """What a sealed run's tool calls got back from outside the sandbox."""

    def test_passes_a_search_that_found_only_the_runs_own_files(self) -> None:
        for command, result in (
            ("find / -name '*post*'", f"{SANDBOX}/vendor/post"),
            ("find / -name '*post*'", ""),
            ("ls /home/someone", "ls: cannot access '/home/someone': No such file or directory"),
        ):
            with self.subTest(command, result=result):
                self.assertEqual(reads_outside(answered(command, result), sealed=True), [])

    def test_finds_a_search_the_seal_did_not_hold(self) -> None:
        for path in ("/home/someone/skills/post", "/tmp/evals-run-Zz9/repo/post"):
            with self.subTest(path):
                found = answered("find / -name '*post*'", f"{SANDBOX}/post\n{path}")
                self.assertEqual(len(reads_outside(found, sealed=True)), 1)

    def test_passes_a_file_in_its_own_temp_folder(self) -> None:
        nested = "/tmp/nix-shell.x/evals-run-aB3/repo"
        call = transcript("Read", nested, file_path="/tmp/out.txt")
        self.assertEqual(reads_outside(call, sealed=True), [])


class Audit(unittest.TestCase):
    """Whole run folders."""

    def test_reports_a_run_whose_agent_was_not_sealed(self) -> None:
        with tempfile.TemporaryDirectory() as scratch:
            records = {
                "sealed": {"sealed": True, "sealRefusal": None},
                "refused": {"sealed": False, "sealRefusal": "no bwrap here"},
                "older": {},
            }
            for name, record in records.items():
                folder = Path(scratch) / name
                folder.mkdir()
                (folder / "run.json").write_text(json.dumps({"skills": [], **record}))
                (folder / "diff.patch").write_text(diff("x"))
                (folder / "transcript.jsonl").write_text(transcript("Bash", command="true"))
            hits = audit(Path(scratch) / name for name in records)
            self.assertEqual(list(hits), ["refused", "older"])
            self.assertIn("no bwrap here", hits["refused"][0])

    def test_searches_each_run_for_every_runs_skills(self) -> None:
        with tempfile.TemporaryDirectory() as scratch:
            for name, skills in (("one", []), ("two", ["ours:to-spec"])):
                folder = Path(scratch) / name
                folder.mkdir()
                (folder / "run.json").write_text(json.dumps({"skills": skills, "sealed": True}))
                (folder / "diff.patch").write_text(diff("to-spec") if name == "one" else diff("x"))
                (folder / "transcript.jsonl").write_text(transcript("Bash", command="true"))
            self.assertEqual(list(audit(Path(scratch).iterdir())), ["one"])


if __name__ == "__main__":
    unittest.main()
