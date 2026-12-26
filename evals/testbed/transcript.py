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
from itertools import takewhile
from pathlib import Path
from typing import Any

FILE_TOOLS = {"Edit", "Write", "MultiEdit"}
# How a step of a shell command writes files whose names it holds: a redirection straight to one, or
# an edit in place or a short program anywhere in it.
WRITES = r"""\bsed\b[^\n]*\s-\w*i|\bperl\b[^\n]*\s-\w*i|\.write\(|write_text\(|[wW]riteFile"""
REDIRECTS = r"(?:>>?|\btee\b(?:\s+-a)?)\s*[\"']?\S*?"
SEPARATORS = re.compile(r"&&|\|\||[;|]")
HEREDOC = re.compile(r"<<-?\s*[\"']?(\w+)")


def steps(command: str) -> Iterator[str]:
    """A shell command's steps in order, each with its here-document, if it has one."""
    lines = iter(command.split("\n"))
    for line in lines:
        *before, last = SEPARATORS.split(line)
        given = HEREDOC.search(line)
        if given is None:
            yield from (*before, last)
            continue
        # What follows the here-document's mark on its line is taken as part of the same step
        opened = next(at for at, part in enumerate((*before, last)) if HEREDOC.search(part))
        yield from (*before, last)[:opened]
        end = given[1]
        body = takewhile(lambda each, end=end: each.strip() != end, lines)
        yield "\n".join([line, *body])


def tool_calls(transcript: Path) -> Iterator[tuple[str, dict[str, Any]]]:
    """Each tool the agent called, with its input, in order."""
    for line in transcript.read_text().splitlines():
        event = json.loads(line)
        if event.get("type") != "assistant":
            continue
        for block in event["message"]["content"]:
            if block["type"] == "tool_use":
                yield block["name"], block["input"]


def writes(step: str, path: str) -> bool:
    """Whether a step of a shell command changes a file whose path matches."""
    return (
        re.search(path, step) is not None
        and re.search(f"{WRITES}|{REDIRECTS}(?:{path})", step) is not None
    )


def is_red_first(transcript: Path, tests: str, source: str, command: str) -> bool:
    """Whether a test was written, then run, before the source first changed."""
    has_test = False
    for tool, given in tool_calls(transcript):
        if tool in FILE_TOOLS:
            if re.search(source, given["file_path"]):
                return False
            has_test = has_test or re.search(tests, given["file_path"]) is not None
        for step in steps(given.get("command", "")) if tool == "Bash" else ():
            if writes(step, source):
                return False
            if has_test and re.search(command, step):
                return True
            has_test = has_test or writes(step, tests)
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
