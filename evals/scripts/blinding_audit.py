#!/usr/bin/env python3
"""Finds what could tell a grader, or an agent, more about a run than it should know.

Usage: blinding_audit.py <run folder>...
       blinding_audit.py --inputs <file> <run folder>...

Prints JSON: each run with a hit, by folder name, and its hits. Give it a whole cohort at once,
since each run is searched for the skills of all of them. Four things are hits:

- A skill named in the run's diff: in a line it adds or a file it touches, `.agents/` aside, which
  the grader never sees. A skill named by one ordinary word (`verify`) counts only where the text
  calls it a skill.
- A skill named in the run's final reply or a shell command it ran, by the same rule, paths in an
  agent's own folders aside. Only a fixture with `graderSeesRun` shows its grader these, and the
  names are cut from them, so such a hit says where to check what the cut left.
- A path outside the run's sandbox in a tool call. A file tool's path counts anywhere but the
  system's folders and the temp folder; a shell command's only under a home or a mounted disk, or
  in another run's folder, since commands hold much that only looks like a path.

With `--inputs`, it checks instead what the grader is shown: the file holds the cohort's built
inputs, as `packages/evals/scripts/grader-inputs.ts` prints them. A skill's name, a plugin's name
or a redaction mark in a reply or a command list fails it. It prints each condition's count of
marks, each run counted once, and the marks by run, and exits 1 when there is any.
"""

import json
import re
import sys
from collections.abc import Iterable, Iterator
from os.path import normpath
from pathlib import Path, PurePosixPath
from typing import Any

NOTES = re.compile(r'diff --git "?a/\.agents/')
# What every run may read: the system's own files hold nothing about the cohort.
SYSTEM = ("/nix", "/usr", "/bin", "/sbin", "/lib", "/lib64", "/etc", "/dev", "/proc", "/sys")
SYSTEM += ("/run/current-system", "/opt", "/System", "/Library")
# A capital after /root/ is a Godot node path (`/root/Main`), not a file.
PRIVATE = r"/(?:(?:home|Users|mnt|media|srv|Volumes)(?![\w.-])|root(?=/[a-z.]))(?:/[\w.@%+:-]+)*"
ANOTHER_RUN = r"(?:/[\w.+@~-]+)*/evals-[\w-]+(?:/[\w.@%+:-]+)*"
COMMAND_PATH = re.compile(rf"(?<![\w.~}}/-])(?:{PRIVATE}|{ANOTHER_RUN})")
WHOLE_DISK = re.compile(r"\b(?:find|fd|ls|tree|du|rg|grep)\b[^|;&\n]*\s(/)(?=\s|$)")
# As grader-input.ts cuts them from a reply and a command, whole.
AGENT_PATH = re.compile(
    r"(?<![^\s'\"`;|&()<>])[^\s'\"`;|&()<>]*\.(?:claude|codex|agents)(?![\w-])[^\s'\"`;|&()<>]*"
)
REDACTION = re.compile(r"<(?:redacted|path|workdir|sha|ref)>")
ACCOUNT = r"<(?P<part>reply|commands)-{side}>\n(?P<text>.*?)\n</(?P=part)-{side}>"
PATH_INPUTS = ("file_path", "path", "notebook_path")


def skill_pattern(skills: Iterable[str]) -> re.Pattern[str]:
    """What matches a mention of any of these skills (`<source>:<name>`); nothing, for no skills."""
    forms: set[str] = set()
    for skill in skills:
        name = re.escape(skill.rpartition(":")[2])
        forms |= {
            re.escape(skill),
            rf"skills/{name}",
            rf"{name}[`'\"*]* skill",
            rf"skill [`'\"*]*{name}",
        }
        if "-" in skill.rpartition(":")[2]:
            forms.add(name)
    # The longest first, so the hit shown is the most telling form.
    ordered = sorted(forms, key=lambda form: (-len(form), form))
    return re.compile(rf"(?<![\w-])(?:{'|'.join(ordered) or '(?!)'})(?![\w-])", re.IGNORECASE)


def skills_named(diff: str, pattern: re.Pattern[str]) -> list[str]:
    """The skills a diff names, each with the file it names it in."""
    hits: dict[str, None] = {}
    for file in re.split(r"^(?=diff --git )", diff, flags=re.MULTILINE):
        header, _, body = file.partition("\n")
        if not header or NOTES.match(header):
            continue
        path = header.rpartition(" b/")[2].strip('"')
        added = [line[1:] for line in body.splitlines() if re.match(r"\+(?!\+\+ )", line)]
        for text in (path, *added):
            hits |= {f"the diff names {m[0]!r} in {path}": None for m in pattern.finditer(text)}
    return list(hits)


def events(transcript: str) -> Iterator[dict[str, Any]]:
    """A transcript's events; a line cut short is skipped."""
    for line in transcript.splitlines():
        try:
            event = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(event, dict):
            yield event


def plain(path: str) -> str:
    """A path without `.` and `..`, and without the `/private` macOS puts before its temp folder."""
    return re.sub(r"^/private(?=/)", "", normpath(path))


def is_under(path: str, folders: Iterable[str]) -> bool:
    """Whether a path is one of these folders, or in one."""
    return any(PurePosixPath(path).is_relative_to(folder) for folder in folders)


def sandbox_of(cwd: str) -> str:
    """A run's own folder, the one that holds its working folder."""
    return str(PurePosixPath(plain(cwd)).parent)


def account_names(transcript: str, pattern: re.Pattern[str]) -> list[str]:
    """The skills named in a run's final reply and its shell commands, once each."""
    reply = ""
    commands: list[str] = []
    for event in events(transcript):
        item = event.get("item") if event.get("type") == "item.completed" else None
        if isinstance(item, dict):
            reply = item.get("text", reply) if item.get("type") == "agent_message" else reply
            commands.append(str(item.get("command", "")))
        if event.get("type") == "result":
            reply = str(event.get("result", reply))
        for call in blocks(event, "tool_use"):
            commands.append(str(call["input"].get("command", "")))
    shown = [("the final reply", reply), *(("a command", command) for command in commands)]
    hits: dict[str, None] = {}
    for where, text in shown:
        matches = pattern.finditer(AGENT_PATH.sub("<path>", text))
        hits |= {f"{where} names {match[0]!r}": None for match in matches}
    return list(hits)


def outside(tool_input: dict[str, Any], cwd: str, sealed: bool) -> list[str]:
    """The paths one tool call names outside the sandbox and the run's temp folder."""
    sandbox = sandbox_of(cwd)
    scratch = [str(PurePosixPath(sandbox).parent), *(["/tmp"] if sealed else [])]
    found: list[str] = []
    for key in PATH_INPUTS:
        path = tool_input.get(key)
        if not isinstance(path, str) or path.startswith(("~", "$")):
            continue
        full = plain(str(PurePosixPath(cwd) / path))
        in_scratch = is_under(full, scratch) and not re.match(ANOTHER_RUN, full)
        if not in_scratch and not is_under(full, SYSTEM):
            found.append(full)
    command = tool_input.get("command")
    if isinstance(command, str):
        found += [plain(match[0]) for match in COMMAND_PATH.finditer(command)]
        found += [match[1] for match in WHOLE_DISK.finditer(command)]
    return [path for path in found if not is_under(path, [sandbox])]


def blocks(event: dict[str, Any], kind: str) -> list[dict[str, Any]]:
    """An event's content blocks of one kind."""
    message = event.get("message")
    content = message.get("content") if isinstance(message, dict) else None
    listed = content if isinstance(content, list) else []
    return [each for each in listed if isinstance(each, dict) and each.get("type") == kind]


def leaked(result: dict[str, Any], named: list[str], tool_input: dict[str, Any], cwd: str) -> bool:
    """Whether a call naming these paths read one: a file tool's file, or a path in the output."""
    if not result.get("is_error") and any(key in tool_input for key in PATH_INPUTS):
        return True
    content = result.get("content")
    parts = content if isinstance(content, list) else [{"text": content}]
    text = "\n".join(str(part.get("text", "")) for part in parts)
    shown = {plain(match[0]) for match in COMMAND_PATH.finditer(text)}
    return any(not is_under(path, [sandbox_of(cwd)]) and path not in named for path in shown)


def reads_outside(transcript: str, sealed: bool = False) -> list[str]:
    """What a run's tool calls name outside its sandbox, or if sealed, read there; once each."""
    cwd = ""
    calls: dict[str, tuple[str, dict[str, Any], list[str]]] = {}
    results: dict[str, dict[str, Any]] = {}
    for event in events(transcript):
        if event.get("subtype") == "init":
            cwd = event.get("cwd") or cwd
        for call in blocks(event, "tool_use") if cwd else []:
            named = outside(call["input"], cwd, sealed)
            calls[call.get("id", str(len(calls)))] = (call["name"], call["input"], named)
        results |= {each["tool_use_id"]: each for each in blocks(event, "tool_result")}
    if not cwd:
        return ["the transcript names no working folder, so its reads are unknown"]
    hits: dict[str, None] = {}
    for call_id, (tool, tool_input, named) in calls.items():
        # A sealed call can ask for anything, so what counts is what came back
        if sealed and not leaked(results.get(call_id, {"is_error": True}), named, tool_input, cwd):
            continue
        hits |= {f"{tool} names {path}, outside the sandbox": None for path in named}
    return list(hits)


def audit(runs: Iterable[Path]) -> dict[str, list[str]]:
    """Each run's hits, by its folder's name, for the runs that have any."""
    folders = list(runs)
    records = [json.loads((run / "run.json").read_text()) for run in folders]
    pattern = skill_pattern({skill for record in records for skill in record["skills"]})
    hits: dict[str, list[str]] = {}
    for run, record in zip(folders, records, strict=True):
        sealed = record.get("sealed") is True
        why = record.get("sealRefusal") or "run.json doesn't say it was"
        found = [] if sealed else [f"the agent wasn't sealed off from the machine: {why}"]
        found += skills_named((run / "diff.patch").read_text(), pattern)
        transcript = (run / "transcript.jsonl").read_text()
        found += account_names(transcript, pattern)
        found += reads_outside(transcript, sealed)
        if found:
            hits[run.name] = found
    return hits


def input_marks(text: str, skills: Iterable[str]) -> tuple[list[str], list[str]]:
    """What run A's and run B's reply and commands, as a grader's input shows them, give away."""
    named = list(skills)
    plugins = {skill.rpartition(":")[0] for skill in named} - {""}
    plugin = "|".join(re.escape(each) if "-" in each else f"{re.escape(each)}:" for each in plugins)
    patterns = [skill_pattern(named), REDACTION, re.compile(plugin or "(?!)", re.IGNORECASE)]

    def marks(side: str) -> list[str]:
        shown = re.finditer(ACCOUNT.format(side=side), text, re.DOTALL)
        parts = [part["text"] for part in shown]
        return [m[0] for part in parts for pattern in patterns for m in pattern.finditer(part)]

    return marks("a"), marks("b")


def audit_inputs(inputs: Path, runs: Iterable[Path]) -> dict[str, dict[str, Any]]:
    """The marks in a cohort's built inputs: how many by condition, and which by run."""
    records = {run.name: json.loads((run / "run.json").read_text()) for run in runs}
    skills = {skill for record in records.values() for skill in record["skills"]}
    found: dict[str, list[str]] = {}
    for line in inputs.read_text().splitlines():
        pair = json.loads(line)
        found |= zip((pair["a"], pair["b"]), input_marks(pair["input"], skills), strict=True)
    counts = dict.fromkeys(sorted(record["condition"] for record in records.values()), 0)
    for run, marks in found.items():
        counts[records[run]["condition"]] += len(marks)
    return {"marks": counts, "runs": {run: marks for run, marks in found.items() if marks}}


def main(runs: list[str]) -> int:
    """Audits the runs and returns 0 whatever it finds, or their inputs and returns 1 on a mark."""
    if not runs or (runs[0] == "--inputs" and len(runs) < 3):
        print(__doc__, file=sys.stderr)
        return 2
    if runs[0] == "--inputs":
        report = audit_inputs(Path(runs[1]), [Path(run) for run in runs[2:]])
        print(json.dumps(report, indent=2))
        return 1 if report["runs"] else 0
    print(json.dumps(audit(Path(run) for run in runs), indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
