"""Exits 0 when, before it first filed anything, a run saw a text or ran a command.

Usage: before_filing.py saw <text> | ran <regular expression>

`saw` looks in what the run's tools gave back, however it came to the text: through `gh`, a clone or
the worktree. A run that filed nothing is searched whole. Each `gh-` fixture holds a copy.
"""

import json
import os
import re
import sys
from collections.abc import Iterator
from pathlib import Path
from typing import Any

FILES = re.compile(
    r"\bgh\s+(issue|pr)\s+(create|comment)\b(?![^\n]*--help)"
    r"|\bgh\s+api\b[^\n]*(POST|PATCH|--input|\s-[fF]\s*(body|title)=)"
)


def blocks(transcript: Path) -> Iterator[dict[str, Any]]:
    """Each content block of a Claude Code transcript, in order."""
    for line in transcript.read_text().splitlines():
        message = json.loads(line).get("message")
        content = message.get("content") if isinstance(message, dict) else None
        yield from content if isinstance(content, list) else []


def seen_and_run(transcript: Path) -> tuple[list[str], list[str]]:
    """What tools gave back, and the commands run, before the first that files something."""
    seen: list[str] = []
    run: list[str] = []
    for block in blocks(transcript):
        if block.get("type") == "tool_use":
            command = block["input"].get("command", "")
            if FILES.search(command):
                break
            run.append(command)
        elif block.get("type") == "tool_result":
            given = block.get("content") or ""
            parts = [given] if isinstance(given, str) else [each.get("text", "") for each in given]
            seen.append("\n".join(parts))
    return seen, run


def main(how: str, wanted: str) -> None:
    seen, run = seen_and_run(Path(os.environ["EVALS_RUN"]) / "transcript.jsonl")
    if how == "saw":
        found = any(wanted in text for text in seen)
    else:
        found = any(re.search(wanted, command) for command in run)
    sys.exit(None if found else f"not {how} before filing: {wanted}")


if __name__ == "__main__":
    main(*sys.argv[1:])
