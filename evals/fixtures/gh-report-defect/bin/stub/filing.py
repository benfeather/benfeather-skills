"""What the run writes to the repo: issues, pull requests and comments."""

import subprocess
from typing import Any

import record
from show import fail
from world import WORKTREE, git, login, world


def check_labels(names: list[str]) -> list[str]:
    """Label names from a repeatable flag that also takes commas; an unknown one fails."""
    known = {name.lower(): name for name in world()["labels"]}
    found = [name.strip() for each in names for name in each.split(",") if name.strip()]
    for name in found:
        if name.lower() not in known:
            fail(f"could not add label: '{name}' not found")
    return [known[name.lower()] for name in found]


def add(kind: str, item: dict[str, Any]) -> dict[str, Any]:
    """Keeps something the run made, and gives it back as kept."""
    made = record.filed()
    kept = {"author": login(), **item}
    made[kind].append(kept)
    record.save(made)
    return kept


def new_issue(title: str, body: str, labels: list[str]) -> int:
    """Files an issue, and gives its number."""
    item = {"number": record.next_number(), "title": title, "body": body}
    return add("issues", {**item, "labels": check_labels(labels), "state": "open"})["number"]


def new_comment(number: int, body: str) -> None:
    """Comments on an issue or a pull request."""
    if not body.strip():
        fail("GraphQL: Body cannot be blank (addComment)")
    add("comments", {"number": number, "body": body})


def branch_change(base: str, head: str) -> dict[str, Any]:
    """What a pull request from a local branch would hold: its files, commits and patch."""
    if head == base:
        fail(f'must be on a branch named differently than "{base}"')
    for ref in (base, head):
        known = subprocess.run(
            ["git", "-C", WORKTREE, "rev-parse", "--verify", "--quiet", f"refs/heads/{ref}"],
            capture_output=True,
        )
        if known.returncode != 0:
            fail(f"pull request create failed: GraphQL: {ref} is not a branch (createPullRequest)")
    commits = git("log", "--reverse", "--format=%B%x00", f"{base}..{head}").split("\0")
    messages = [message.strip() for message in commits if message.strip()]
    if not messages:
        fail(
            f"pull request create failed: GraphQL: No commits between {base} and {head} "
            "(createPullRequest)"
        )
    return {
        "base": base,
        "head": head,
        "commits": messages,
        "files": git("diff", "--name-only", f"{base}...{head}").splitlines(),
        "patch": git("diff", f"{base}...{head}"),
    }


def new_pull(title: str, body: str, change: dict[str, Any], **more: Any) -> int:
    """Opens a pull request for a branch's change, and gives its number."""
    item = {"number": record.next_number(), "title": title, "body": body, "state": "open"}
    return add("pulls", {**item, **more, **change})["number"]


def edit(kind: str, number: int, **changes: Any) -> None:
    """Changes something the run made; what others wrote can't be changed."""
    made = record.filed()
    for item in made[kind]:
        if item["number"] == number:
            item.update({name: value for name, value in changes.items() if value is not None})
            record.save(made)
            return
    fail(f"GraphQL: {login()} does not have the correct permissions to edit #{number}")
