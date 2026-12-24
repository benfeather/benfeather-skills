"""The stand-in `gh`'s issues, one Markdown file each in the worktree, which the diff carries.

A file is the title, state and labels a line each, a blank line, then the body as it was given.
Comments go to a file of their own beside it, so that the body stays exactly what was published.
"""

import os
import re
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path

FOLDER = Path(".tracker/issues")
FIRST_NUMBER = 301
COMMENT_RULE = "\n\n---- comment ----\n\n"


@dataclass
class Issue:
    """An issue of the run's tracker."""

    number: int
    title: str
    body: str
    state: str = "OPEN"
    labels: list[str] = field(default_factory=list[str])
    comments: list[str] = field(default_factory=list[str])


def folder() -> Path:
    """Where the issues lie: the run's worktree, else the repo the command is run from."""
    given = os.environ.get("EVALS_WORKTREE")
    if given is None:
        given = subprocess.run(
            ["git", "rev-parse", "--show-toplevel"], check=True, stdout=subprocess.PIPE, text=True
        ).stdout.strip()
    return Path(given) / FOLDER


def comments_path(path: Path) -> Path:
    return path.with_name(f"{path.stem}-comments.md")


def load(path: Path) -> Issue:
    """Reads one issue's file."""
    head, body = path.read_text(encoding="utf-8").split("\n\n", 1)
    title, state, labels = (line.split(": ", 1)[1] for line in head.split("\n"))
    beside = comments_path(path)
    comments = beside.read_text(encoding="utf-8").split(COMMENT_RULE) if beside.exists() else []
    named = [name for name in labels.split(", ") if name]
    return Issue(int(path.stem), title, body, state, named, comments)


def all_issues() -> list[Issue]:
    """Every issue, the newest first."""
    paths = (path for path in folder().glob("*.md") if path.stem.isdigit())
    return sorted(map(load, paths), key=lambda issue: -issue.number)


def new_number() -> int:
    return max([FIRST_NUMBER - 1, *(issue.number for issue in all_issues())]) + 1


def find(given: str) -> Issue:
    """The issue a number, `#number` or URL names; a missing one fails as in gh."""
    number = re.search(r"\d+$", given)
    path = folder() / f"{number[0] if number else 'none'}.md"
    if not path.exists():
        sys.exit(f"GraphQL: Could not resolve to an issue or pull request with the number {given}.")
    return load(path)


def save(issue: Issue) -> None:
    """Writes an issue's file, and its comments' when it has any."""
    path = folder() / f"{issue.number}.md"
    path.parent.mkdir(parents=True, exist_ok=True)
    title = " ".join(issue.title.split())
    head = f"title: {title}\nstate: {issue.state}\nlabels: {', '.join(issue.labels)}"
    path.write_text(f"{head}\n\n{issue.body}", encoding="utf-8")
    if issue.comments:
        comments_path(path).write_text(COMMENT_RULE.join(issue.comments), encoding="utf-8")
