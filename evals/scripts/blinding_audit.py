#!/usr/bin/env python3
"""Finds what could tell a grader, or an agent, more about a run than it should know.

Usage: blinding_audit.py <run folder>...

Prints JSON: each run with a hit, by folder name, and its hits. Give it a whole cohort at once,
since each run is searched for the skills of all of them. Two things are hits:

- A skill named in the run's diff: in a line it adds or a file it touches, `.agents/` aside, which
  the grader never sees. A skill named by one ordinary word (`verify`) counts only where the text
  calls it a skill.
- A path outside the run's sandbox in a tool call. A file tool's path counts anywhere but the
  system's folders and the temp folder; a shell command's only under a home or a mounted disk, or
  in another run's folder, since commands hold much that only looks like a path.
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


def outside(tool_input: dict[str, Any], cwd: str) -> list[str]:
    """The paths one tool call names outside the sandbox, the folder that holds `cwd`."""
    sandbox = str(PurePosixPath(plain(cwd)).parent)
    scratch = str(PurePosixPath(sandbox).parent)
    found: list[str] = []
    for key in PATH_INPUTS:
        path = tool_input.get(key)
        if not isinstance(path, str) or path.startswith(("~", "$")):
            continue
        full = plain(str(PurePosixPath(cwd) / path))
        in_scratch = is_under(full, [scratch]) and not re.match(ANOTHER_RUN, full)
        if not in_scratch and not is_under(full, SYSTEM):
            found.append(full)
    command = tool_input.get("command")
    if isinstance(command, str):
        found += [plain(match[0]) for match in COMMAND_PATH.finditer(command)]
        found += [match[1] for match in WHOLE_DISK.finditer(command)]
    return [path for path in found if not is_under(path, [sandbox])]


def reads_outside(transcript: str) -> list[str]:
    """What a run's tool calls name outside its sandbox, once each."""
    cwd = ""
    hits: dict[str, None] = {}
    for event in events(transcript):
        if event.get("subtype") == "init":
            cwd = event.get("cwd") or cwd
        content = (
            event.get("message", {}).get("content") if event.get("type") == "assistant" else []
        )
        for block in content if isinstance(content, list) and cwd else []:
            if block.get("type") == "tool_use":
                paths = outside(block["input"], cwd)
                hits |= {
                    f"{block['name']} names {path}, outside the sandbox": None for path in paths
                }
    return (
        list(hits) if cwd else ["the transcript names no working folder, so its reads are unknown"]
    )


def audit(runs: Iterable[Path]) -> dict[str, list[str]]:
    """Each run's hits, by its folder's name, for the runs that have any."""
    folders = list(runs)
    records = [json.loads((run / "run.json").read_text()) for run in folders]
    pattern = skill_pattern({skill for record in records for skill in record["skills"]})
    hits: dict[str, list[str]] = {}
    for run in folders:
        named = skills_named((run / "diff.patch").read_text(), pattern)
        found = named + reads_outside((run / "transcript.jsonl").read_text())
        if found:
            hits[run.name] = found
    return hits


def main(runs: list[str]) -> int:
    """Audits the runs, prints their hits, and returns 0 whatever it finds."""
    if not runs:
        print(__doc__, file=sys.stderr)
        return 2
    print(json.dumps(audit(Path(run) for run in runs), indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
