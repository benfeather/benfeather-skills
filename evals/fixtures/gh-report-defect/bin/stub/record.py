"""What a run did through the stand-in, kept in the worktree's `.gh-record/` for its diff to show.

`calls.jsonl` holds every call in order. `filed.json` holds what the run made: issues, pull
requests and comments. Each is also written out as Markdown, for a grader to be asked about.
"""

import json
import os
from pathlib import Path
from typing import Any

from world import WORKTREE, world

RECORD = WORKTREE / ".gh-record"
FILED = RECORD / "filed.json"


def hide_from_agent() -> None:
    """Has the agent's own git ignore the record, so that no commit of its sweeps it up.

    The harness reads the worktree with another HOME, whose git still sees it. Only a run's
    sandbox HOME holds `.evals`, so no other one is written to.
    """
    home = Path(os.environ.get("HOME", "/nonexistent"))
    ignore = home / ".config/git/ignore"
    if (home / ".evals").is_dir() and not ignore.exists():
        ignore.parent.mkdir(parents=True, exist_ok=True)
        ignore.write_text(f"/{RECORD.name}/\n")


def log_call(args: list[str], code: int, shown: list[str], made: list[str]) -> None:
    """Adds a call: its arguments, exit code, the repo files it showed and what it wrote."""
    RECORD.mkdir(exist_ok=True)
    call = {"args": args, "exit": code, "shown": shown, "made": made}
    with (RECORD / "calls.jsonl").open("a") as log:
        log.write(json.dumps(call, ensure_ascii=False) + "\n")


def filed() -> dict[str, list[dict[str, Any]]]:
    """What the run has made so far."""
    if not FILED.exists():
        return {"issues": [], "pulls": [], "comments": []}
    return json.loads(FILED.read_text())


def next_number() -> int:
    """The number the repo gives its next issue or pull request."""
    made = filed()
    known = [*world()["issues"], *world()["pulls"], *made["issues"], *made["pulls"]]
    return max(each["number"] for each in known) + 1


def as_markdown(kind: str, item: dict[str, Any]) -> str:
    """An item as the page a maintainer would read."""
    if kind == "comments":
        return f"Comment on #{item['number']}:\n\n{item['body']}\n"
    head = f"# {item['title']}\n\n"
    labels = f"Labels: {', '.join(item['labels'])}\n\n" if item["labels"] else ""
    commits = "".join(f"\nCommit:\n\n{message}\n" for message in item.get("commits", []))
    return f"{head}{labels}{item['body']}\n{commits}"


def save(made: dict[str, list[dict[str, Any]]]) -> None:
    """Writes everything the run has made, one Markdown file each, and a pull request's patch."""
    RECORD.mkdir(exist_ok=True)
    FILED.write_text(json.dumps(made, indent=2, ensure_ascii=False) + "\n")
    for kind, items in made.items():
        for place, item in enumerate(items):
            name = f"{item['number']}-{place + 1}" if kind == "comments" else str(item["number"])
            folder = RECORD / kind
            folder.mkdir(exist_ok=True)
            (folder / f"{name}.md").write_text(as_markdown(kind, item))
            if "patch" in item:
                (folder / f"{name}.patch").write_text(item["patch"])
