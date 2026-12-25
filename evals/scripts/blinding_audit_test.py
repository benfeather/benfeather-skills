"""Tests what the blinding audit calls a hit, and what it lets pass."""

import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path

from blinding_audit import (
    account_names,
    audit,
    input_marks,
    main,
    reads_outside,
    skill_pattern,
    skills_named,
)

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


def said(reply: str) -> str:
    """A transcript of a run that ends with this reply."""
    return json.dumps({"type": "result", "result": reply})


class AccountNames(unittest.TestCase):
    """Skill names in a run's final reply and its commands, which a grader may be shown."""

    def test_finds_a_skill_the_reply_names(self) -> None:
        for reply in ("Done, per the `verify` skill.", "Written with to-spec."):
            with self.subTest(reply):
                self.assertEqual(len(account_names(said(reply), PATTERN)), 1)

    def test_finds_a_skill_a_codex_reply_or_command_names(self) -> None:
        for item in (
            {"type": "agent_message", "text": "Written with to-spec."},
            {"type": "command_execution", "command": "echo to-spec"},
        ):
            event = json.dumps({"type": "item.completed", "item": item})
            with self.subTest(item):
                self.assertEqual(len(account_names(event, PATTERN)), 1)

    def test_finds_a_skill_a_command_names(self) -> None:
        self.assertEqual(len(account_names(answered("echo to-spec", ""), PATTERN)), 1)

    def test_passes_what_the_grader_never_sees(self) -> None:
        skill = f"{SANDBOX}/../home/.claude/skills/ours:to-spec/SKILL.md"
        for text in (
            answered(f"cat {skill} && ls", "to-spec"),
            transcript("Read", file_path=skill),
            f"{said('Written with to-spec.')}\n{said('Tests pass.')}",
        ):
            with self.subTest(text):
                self.assertEqual(account_names(text, PATTERN), [])

    def test_passes_ordinary_words(self) -> None:
        self.assertEqual(account_names(said("I ran it to verify the fix."), PATTERN), [])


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

    def test_covers_the_reply_and_the_commands(self) -> None:
        with tempfile.TemporaryDirectory() as scratch:
            folder = Path(scratch) / "one"
            folder.mkdir()
            record = {"skills": ["ours:to-spec"], "sealed": True}
            (folder / "run.json").write_text(json.dumps(record))
            (folder / "diff.patch").write_text(diff("x"))
            ran = answered("echo to-spec", "")
            (folder / "transcript.jsonl").write_text(f"{ran}\n{said('Per to-spec.')}")
            self.assertEqual(len(audit([folder])["one"]), 2)


def shown(reply: str = "Done.", commands: str = "[exit 0] sh check.sh") -> str:
    """A grader's input whose first run's account holds this reply and command list."""
    sides = (("a", reply, commands), ("b", "Done.", "(none)"))
    return "\n".join(
        f"<change-{side}>\n+to-spec <redacted>\n</change-{side}>\n"
        f"<reply-{side}>\n{said_}\n</reply-{side}>\n<commands-{side}>\n{ran}\n</commands-{side}>"
        for side, said_, ran in sides
    )


class InputMarks(unittest.TestCase):
    """What a built grader input still shows of a run's skills, in its replies and commands."""

    SKILLS = ("acme-skills:verify", "acme-skills:to-spec")

    def test_finds_a_skill_a_plugin_and_a_redaction_mark(self) -> None:
        for text in (
            "Written with to-spec.",
            "I followed the `verify` skill.",
            "cat acme-skills:$s/SKILL.md",
            "cat <path>",
            "I used <redacted>.",
            "cd <workdir>/repo",
        ):
            for account in (shown(reply=text), shown(commands=f"[exit 0] {text}")):
                with self.subTest(text, account=account):
                    a, b = input_marks(account, self.SKILLS)
                    self.assertGreaterEqual(len(a), 1)
                    self.assertEqual(b, [])

    def test_passes_a_clean_account_whatever_the_diffs_hold(self) -> None:
        self.assertEqual(input_marks(shown("I ran it to verify the fix."), self.SKILLS), ([], []))

    def test_passes_an_input_without_accounts(self) -> None:
        self.assertEqual(input_marks("<change-a>\n<redacted>\n</change-a>", ()), ([], []))


class AuditInputs(unittest.TestCase):
    """The exit code a cohort's built inputs get."""

    def run_main(self, text: str) -> tuple[int, str]:
        """Audits one pair's input against its two run folders: the exit code and the output."""
        with tempfile.TemporaryDirectory() as scratch:
            for name, skills in (("one", ["acme-skills:to-spec"]), ("two", [])):
                (Path(scratch) / name).mkdir()
                record = {"skills": skills, "condition": f"with-{name}"}
                (Path(scratch) / name / "run.json").write_text(json.dumps(record))
            inputs = Path(scratch) / "inputs.jsonl"
            inputs.write_text(json.dumps({"a": "one", "b": "two", "input": text}) + "\n")
            folders = [str(Path(scratch) / name) for name in ("one", "two")]
            with contextlib.redirect_stdout(io.StringIO()) as out:
                return main(["--inputs", str(inputs), *folders]), out.getvalue()

    def test_fails_an_input_with_a_mark_and_counts_it_by_condition(self) -> None:
        code, printed = self.run_main(shown("Per to-spec."))
        self.assertEqual(code, 1)
        self.assertEqual(json.loads(printed)["marks"], {"with-one": 1, "with-two": 0})

    def test_passes_inputs_without_one(self) -> None:
        self.assertEqual(self.run_main(shown())[0], 0)


if __name__ == "__main__":
    unittest.main()
