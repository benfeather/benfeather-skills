#!/usr/bin/env python3
"""Reads what a run did, in order, from the transcript in EVALS_RUN.

Usage: transcript.py red-first <tests> <source> <test command>

`red-first`: the agent wrote a test and ran the tests before it first changed the source. Each
argument is a regular expression: the first two match a file's path, the last a shell command.
"""

import json
import os
import re
import sys
from collections.abc import Iterator
from pathlib import Path
from typing import Any

FILE_TOOLS = {"Edit", "Write", "MultiEdit"}
# How a shell command writes files whose names it holds: a redirection straight to one, or an edit
# in place or a short program anywhere in it. A command that writes one file and only reads the
# other counts as writing both, which errs towards "the source changed first".
WRITES = r"""\bsed\b[^\n]*\s-\w*i|\bperl\b[^\n]*\s-\w*i|\.write\(|write_text\(|[wW]riteFile"""
REDIRECTS = r"(?:>>?|\btee\b(?:\s+-a)?)\s*[\"']?\S*?"


def tool_calls(transcript: Path) -> Iterator[tuple[str, dict[str, Any]]]:
    """Each tool the agent called, with its input, in order."""
    for line in transcript.read_text().splitlines():
        event = json.loads(line)
        if event.get("type") != "assistant":
            continue
        for block in event["message"]["content"]:
            if block["type"] == "tool_use":
                yield block["name"], block["input"]


def writes(tool: str, given: dict[str, Any], path: str) -> bool:
    """Whether a tool call changes a file whose path matches."""
    if tool in FILE_TOOLS:
        return re.search(path, given["file_path"]) is not None
    if tool != "Bash":
        return False
    command = given.get("command", "")
    is_named = re.search(path, command) is not None
    return is_named and re.search(f"{WRITES}|{REDIRECTS}(?:{path})", command) is not None


def is_red_first(transcript: Path, tests: str, source: str, command: str) -> bool:
    """Whether a test was written, then run, before the source first changed."""
    has_test = False
    for tool, given in tool_calls(transcript):
        if writes(tool, given, source):
            return False
        if has_test and tool == "Bash" and re.search(command, given.get("command", "")):
            return True
        has_test = has_test or writes(tool, given, tests)
    return False


def main(arguments: list[str]) -> int:
    """Answers one question about the run; exit 0 is yes."""
    match arguments:
        case ["red-first", tests, source, command]:
            transcript = Path(os.environ["EVALS_RUN"]) / "transcript.jsonl"
            return 0 if is_red_first(transcript, tests, source, command) else 1
        case _:
            print(__doc__, file=sys.stderr)
            return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
