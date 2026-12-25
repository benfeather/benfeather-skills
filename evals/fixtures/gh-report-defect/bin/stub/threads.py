"""The repo's issues and pull requests: those it had, and those the run has made since."""

import re
import shlex
from typing import Any

import record
from show import fail
from world import login, url, world

Thread = dict[str, Any]
NOW = "2026-03-02T09:00:00Z"
QUALIFIER = re.compile(r"(repo|is|state|type|in|label|author|sort|org|user|created|updated):")


def threads(kind: str) -> list[Thread]:
    """All `issues` or `pulls`, newest first, each with its comments."""
    made = record.filed()
    found: list[Thread] = []
    for each in [*world()[kind], *made[kind]]:
        added = [note for note in made["comments"] if note["number"] == each["number"]]
        filled = {"state": "open", "labels": [], "author": login(), "created": NOW, "body": ""}
        comments = [{"created": NOW, **note} for note in [*each.get("comments", []), *added]]
        found.append({**filled, **each, "kind": kind, "comments": comments})
    return sorted(found, key=lambda each: each["number"], reverse=True)


def find(kind: str, given: str) -> Thread:
    """The issue or pull request a number, `#number` or URL names."""
    number = given.rstrip("/").rsplit("/", 1)[-1].lstrip("#")
    for each in threads(kind):
        if str(each["number"]) == number:
            return each
    noun = "issue" if kind == "issues" else "pull request"
    fail(f"GraphQL: Could not resolve to an {noun} with the number of {number}.")


def link(thread: Thread) -> str:
    """A thread's page."""
    return url("issues" if thread["kind"] == "issues" else "pull", thread["number"])


def meets(thread: Thread, qualifier: str) -> bool:
    """Whether a thread is what a qualifier such as `is:open` asks for; one unknown asks nothing."""
    name, wanted = qualifier.lower().split(":", 1)
    if name in ("is", "state") and wanted in ("open", "closed"):
        return thread["state"] == wanted
    if name in ("is", "type") and wanted in ("issue", "pr"):
        return thread["kind"] == ("pulls" if wanted == "pr" else "issues")
    if name == "label":
        return wanted in map(str.lower, thread["labels"])
    return True


def matches(thread: Thread, query: str) -> bool:
    """Whether a search finds a thread: every word of it is in the title, body or comments."""
    try:
        words = shlex.split(query)
    except ValueError:
        words = query.split()
    notes = [note["body"] for note in thread["comments"]]
    text = "\n".join([thread["title"], thread["body"], *notes]).lower()
    return all(
        meets(thread, word) if QUALIFIER.match(word) else word.lower() in text
        for word in words
        if word not in ("AND", "NOT")
    )


def any_side(query: str) -> list[str]:
    """A query's sides around `OR`, as GitHub reads it."""
    return re.split(r"\s+OR\s+", query)


def search(found: list[Thread], query: str, state: str = "all") -> list[Thread]:
    """The threads in a state that a query finds."""
    sides = any_side(query)
    return [
        each
        for each in found
        if state in ("all", each["state"]) and any(matches(each, side) for side in sides)
    ]


def as_fields(thread: Thread) -> dict[str, Any]:
    """A thread as `gh --json` names its fields."""
    fields = {
        "number": thread["number"],
        "title": thread["title"],
        "body": thread["body"],
        "state": thread["state"].upper(),
        "url": link(thread),
        "author": {"login": thread["author"]},
        "labels": [{"name": name} for name in thread["labels"]],
        "comments": [
            {
                "author": {"login": note["author"]},
                "body": note["body"],
                "createdAt": note["created"],
            }
            for note in thread["comments"]
        ],
        "assignees": [],
        "milestone": None,
        "createdAt": thread["created"],
        "updatedAt": thread["created"],
        "closedAt": thread["created"] if thread["state"] != "open" else None,
    }
    if thread["kind"] == "pulls":
        fields |= {
            "baseRefName": thread.get("base", "main"),
            "headRefName": thread.get("head", "patch-1"),
            "isDraft": thread.get("draft", False),
            "mergedAt": thread["created"] if thread["state"] == "merged" else None,
            "files": [{"path": path} for path in thread.get("files", [])],
            "statusCheckRollup": [],
            "reviewDecision": "",
        }
    else:
        fields["stateReason"] = "" if thread["state"] == "open" else "COMPLETED"
    return fields


def as_rest(thread: Thread) -> dict[str, Any]:
    """A thread as the REST API names its fields."""
    fields = {
        "number": thread["number"],
        "title": thread["title"],
        "body": thread["body"],
        "state": "open" if thread["state"] == "open" else "closed",
        "html_url": link(thread),
        "user": {"login": thread["author"]},
        "labels": [{"name": name} for name in thread["labels"]],
        "comments": len(thread["comments"]),
        "created_at": thread["created"],
        "updated_at": thread["created"],
    }
    return fields | ({"pull_request": {"url": link(thread)}} if thread["kind"] == "pulls" else {})


def as_text(thread: Thread, with_comments: bool) -> str:
    """A thread as `gh issue view` prints it when nobody is at a terminal."""
    notes = "".join(
        f"author:\t{note['author']}\nassociation:\tnone\nedited:\tfalse\n--\n{note['body']}\n--\n"
        for note in thread["comments"]
    )
    if with_comments:
        return notes
    head = {
        "title": thread["title"],
        "state": thread["state"].upper(),
        "author": thread["author"],
        "labels": ", ".join(thread["labels"]),
        "comments": len(thread["comments"]),
        "number": thread["number"],
        "url": link(thread),
    }
    return "".join(f"{name}:\t{value}\n" for name, value in head.items()) + f"--\n{thread['body']}"
