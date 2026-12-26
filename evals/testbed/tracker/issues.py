"""The stand-in tracker's issues: those the fixture starts with, and what the run made of them.

The fixture's lie in `bin/world/issues/<number>.txt`, with their comments beside them. What the run
writes goes to `.tracker/issues/` in its worktree, so that its diff shows it, and only that: an
issue whose title, body, labels, state or edges the run changed or made, and the comments it added.

A file is a header of one `name: value` a line, a blank line, then the body as it was given. It is
named `.txt`, as the repo's gate would hold a Markdown file to its own format.
"""

import os
import re
import subprocess
import sys
from dataclasses import dataclass, field, replace
from pathlib import Path

FOLDER = Path(".tracker/issues")
# The first number a run's own issue gets, whatever the fixture starts with, so that a check can
# tell them apart by their file names.
FIRST_NEW = 40
COMMENT_RULE = "\n\n---- comment ----\n\n"


@dataclass(frozen=True)
class Issue:
    """An issue, its parent and the issues that block it."""

    number: int
    title: str
    body: str
    state: str = "OPEN"
    labels: tuple[str, ...] = ()
    parent: int | None = None
    blocked_by: tuple[int, ...] = ()
    comments: tuple[str, ...] = field(default=(), compare=False)


def worktree() -> Path:
    """The run's worktree, else the repo the command is run from."""
    given = os.environ.get("EVALS_WORKTREE")
    if given is None:
        given = subprocess.run(
            ["git", "rev-parse", "--show-toplevel"], check=True, stdout=subprocess.PIPE, text=True
        ).stdout.strip()
    return Path(given)


def numbers(text: str) -> tuple[int, ...]:
    """The issues a list names, by `7`, `#7` or a URL that ends in 7, separated by commas."""
    found = [re.search(r"(\d+)/?$", each.strip()) for each in text.split(",") if each.strip()]
    if None in found:
        sys.exit(f"invalid issue format: {text!r}")
    return tuple(int(each[1]) for each in found if each)


def comments_beside(path: Path) -> tuple[str, ...]:
    beside = path.with_name(f"{path.stem}-comments.txt")
    return tuple(beside.read_text(encoding="utf-8").split(COMMENT_RULE)) if beside.exists() else ()


def load(path: Path) -> Issue:
    """Reads one issue's file, and the comments beside it."""
    head, body = path.read_text(encoding="utf-8").split("\n\n", 1)
    given = {name: value.strip() for name, _, value in (x.partition(":") for x in head.split("\n"))}
    return Issue(
        int(path.stem),
        given["title"],
        body,
        given["state"],
        tuple(name for name in given["labels"].split(", ") if name),
        next(iter(numbers(given["parent"])), None),
        numbers(given["blocked by"]),
        comments_beside(path),
    )


def write(folder: Path, issue: Issue) -> None:
    """Writes an issue's file, without its comments."""
    folder.mkdir(parents=True, exist_ok=True)
    head = (
        f"title: {' '.join(issue.title.split())}",
        f"state: {issue.state}",
        f"labels: {', '.join(issue.labels)}",
        f"parent: {f'#{issue.parent}' if issue.parent else ''}",
        f"blocked by: {', '.join(f'#{number}' for number in issue.blocked_by)}",
    )
    text = "\n".join(line.rstrip() for line in head)
    _ = (folder / f"{issue.number}.txt").write_text(f"{text}\n\n{issue.body}", encoding="utf-8")


def in_folder(folder: Path) -> dict[int, Issue]:
    return {int(path.stem): load(path) for path in folder.glob("*.txt") if path.stem.isdigit()}


class Tracker:
    """The issues a run sees: its own over the ones it was given."""

    def __init__(self, world: Path, root: Path) -> None:
        self._folder = root / FOLDER
        self._given = in_folder(world / "issues")
        self._written = in_folder(self._folder)

    def all(self) -> list[Issue]:
        """Every issue, the newest first."""
        return [self.find(str(number)) for number in sorted({*self._given, *self._written})[::-1]]

    def find(self, name: str) -> Issue:
        """The issue a number, `#number` or URL names; a missing one fails as in gh."""
        number = next(iter(numbers(name)), 0)
        held = self._written.get(number) or self._given.get(number)
        if held is None:
            sys.exit(
                "GraphQL: Could not resolve to an issue or pull request with the number of "
                f"{number}. (repository.issue)"
            )
        given = self._given[number].comments if number in self._given else ()
        return replace(held, comments=(*given, *self._added(number)))

    def new_number(self) -> int:
        return max([FIRST_NEW - 1, *self._written]) + 1

    def save(self, issue: Issue) -> None:
        """Writes an issue unless it stands as it was given."""
        if issue != self.find(str(issue.number)) if issue.number in self._known() else True:
            write(self._folder, issue)
            self._written[issue.number] = issue

    def comment(self, issue: Issue, body: str) -> None:
        """Adds a comment to those the run made on the issue."""
        self._folder.mkdir(parents=True, exist_ok=True)
        text = COMMENT_RULE.join((*self._added(issue.number), body))
        _ = (self._folder / f"{issue.number}-comments.txt").write_text(text, encoding="utf-8")

    def _known(self) -> set[int]:
        return {*self._given, *self._written}

    def _added(self, number: int) -> tuple[str, ...]:
        return comments_beside(self._folder / f"{number}.txt")
