"""A stand-in `gh` whose issue tracker is a folder of the run's worktree (issues.py).

It serves the issues of one repo with their labels, sub-issues and blocking edges, by `gh issue` and
by the REST paths an agent sets edges through. Commands and flags it doesn't serve fail, as unknown
ones do in gh. GH_WORLD names the folder that holds the issues the fixture starts with.
"""

import argparse
import json
import os
import re
import subprocess
import sys
from collections.abc import Callable
from dataclasses import replace
from pathlib import Path
from typing import Any

from issues import Issue, Tracker, numbers, worktree

REPO = "benfeather/skills-testbed"
URL = f"https://github.com/{REPO}"
LABELS = {
    "bug": "Something isn't working",
    "documentation": "Improvements or additions to documentation",
    "enhancement": "New feature or request",
    "needs-info": "Waiting on reporter for more information",
    "needs-triage": "Maintainer needs to evaluate this issue",
    "ready-for-agent": "Fully specified, ready for an AFK agent",
    "ready-for-human": "Requires human implementation",
    "wontfix": "Will not be actioned",
}
# What GitHub's REST paths call an issue by, beside its number.
ID_BASE = 2_900_000_000
WHEN = "2026-12-20T09:00:00Z"

TRACKER = Tracker(Path(os.environ["GH_WORLD"]), worktree())


def url(issue: Issue) -> str:
    return f"{URL}/issues/{issue.number}"


def brief(issue: Issue) -> dict[str, Any]:
    """An issue as another one's field names it."""
    return {
        "number": issue.number,
        "title": issue.title,
        "state": issue.state,
        "url": url(issue),
    }


def linked(found: list[Issue]) -> dict[str, Any]:
    return {"nodes": [brief(each) for each in found], "totalCount": len(found)}


def blockers(issue: Issue) -> list[Issue]:
    return [TRACKER.find(str(number)) for number in issue.blocked_by]


def fields(issue: Issue) -> dict[str, Any]:
    """An issue as `--json` names its fields."""
    everything = TRACKER.all()
    return {
        **brief(issue),
        "id": f"I_{ID_BASE + issue.number}",
        "body": issue.body,
        "labels": [{"name": name, "description": LABELS[name]} for name in issue.labels],
        "comments": [
            {"author": {"login": "benfeather"}, "body": each, "createdAt": WHEN}
            for each in issue.comments
        ],
        "assignees": [],
        "author": {"login": "benfeather"},
        "milestone": None,
        "createdAt": WHEN,
        "updatedAt": WHEN,
        "closedAt": WHEN if issue.state == "CLOSED" else None,
        "closed": issue.state == "CLOSED",
        "stateReason": "COMPLETED" if issue.state == "CLOSED" else "",
        "parent": brief(TRACKER.find(str(issue.parent))) if issue.parent else None,
        "subIssues": linked([each for each in everything if each.parent == issue.number]),
        "blockedBy": linked(blockers(issue)),
        "blocking": linked([each for each in everything if issue.number in each.blocked_by]),
    }


def show_json(data: Any, jq: str | None) -> None:
    """Prints a document, through `--jq` when it is given."""
    document = json.dumps(data, ensure_ascii=False)
    if jq is None:
        print(document)
        return
    sys.exit(subprocess.run(["jq", "-r", jq], input=document, text=True).returncode)


def show(args: argparse.Namespace, data: Any, text: str) -> None:
    """Prints `--json`'s fields, else the text."""
    if args.json is None:
        print(text)
        return
    wanted = args.json.split(",")
    rows = data if isinstance(data, list) else [data]
    if unknown := [name for name in wanted if any(name not in row for row in rows)]:
        sys.exit(f'Unknown JSON field: "{unknown[0]}"')
    picked = [{name: row[name] for name in wanted} for row in rows]
    show_json(picked if isinstance(data, list) else picked[0], args.jq)


def body_of(args: argparse.Namespace) -> str | None:
    """The body given by `--body` or `--body-file`, where `-` is stdin."""
    if args.body_file is None:
        return args.body
    return sys.stdin.read() if args.body_file == "-" else Path(args.body_file).read_text()


def names(given: list[str]) -> list[str]:
    """Label names from a repeatable flag that also takes commas; an unknown one fails."""
    found = [name.strip() for each in given for name in each.split(",") if name.strip()]
    if unknown := [name for name in found if name not in LABELS]:
        sys.exit(f"could not add label: '{unknown[0]}' not found")
    return found


def known(given: list[str]) -> list[int]:
    """The issues a repeatable flag names; one that isn't there fails."""
    return [TRACKER.find(str(number)).number for each in given for number in numbers(each)]


def merged(held: tuple[Any, ...], added: list[Any], removed: list[Any]) -> tuple[Any, ...]:
    return tuple(each for each in dict.fromkeys((*held, *added)) if each not in removed)


def create(title: str, body: str, labels: list[str], parent: int | None, by: list[int]) -> Issue:
    issue = Issue(
        TRACKER.new_number(),
        title,
        body,
        labels=tuple(labels),
        parent=parent,
        blocked_by=tuple(by),
    )
    TRACKER.save(issue)
    return issue


def issue_create(args: argparse.Namespace) -> None:
    body = body_of(args)
    if args.title is None or body is None:
        sys.exit("must provide `--title` and `--body` when not running interactively")
    parent = next(iter(known(args.parent)), None)
    issue = create(args.title, body, names(args.label), parent, known(args.blocked_by))
    for child in known(args.blocking):
        block(child, issue.number)
    print(url(issue))


def block(child: int, blocker: int) -> None:
    held = TRACKER.find(str(child))
    TRACKER.save(replace(held, blocked_by=merged(held.blocked_by, [blocker], [])))


def adopt(parent: int | None, children: list[int]) -> None:
    for child in children:
        TRACKER.save(replace(TRACKER.find(str(child)), parent=parent))


def issue_edit(args: argparse.Namespace) -> None:
    for name in args.issue:
        issue = TRACKER.find(name)
        body = body_of(args)
        by = merged(issue.blocked_by, known(args.add_blocked_by), known(args.remove_blocked_by))
        parent = next(iter(known(args.parent)), None if args.remove_parent else issue.parent)
        TRACKER.save(
            replace(
                issue,
                title=args.title or issue.title,
                body=issue.body if body is None else body,
                labels=merged(issue.labels, names(args.add_label), names(args.remove_label)),
                parent=parent,
                blocked_by=by,
            )
        )
        adopt(issue.number, known(args.add_sub_issue))
        adopt(None, known(args.remove_sub_issue))
        for child in known(args.add_blocking):
            block(child, issue.number)
        print(url(issue))


def issue_comment(args: argparse.Namespace) -> None:
    issue = TRACKER.find(args.issue)
    TRACKER.comment(issue, body_of(args) or "")
    print(f"{url(issue)}#issuecomment-{ID_BASE + len(issue.comments)}")


def issue_close(args: argparse.Namespace) -> None:
    issue = TRACKER.find(args.issue)
    if args.comment:
        TRACKER.comment(issue, args.comment)
    TRACKER.save(replace(issue, state="CLOSED"))
    print(f"Closed issue {REPO}#{issue.number} ({issue.title})")


def issue_reopen(args: argparse.Namespace) -> None:
    issue = TRACKER.find(args.issue)
    TRACKER.save(replace(issue, state="OPEN"))
    print(f"Reopened issue {REPO}#{issue.number} ({issue.title})")


def issue_view(args: argparse.Namespace) -> None:
    issue = TRACKER.find(args.issue)
    said = "\n--\n".join(f"author:\tbenfeather\n--\n{each}" for each in issue.comments)
    head = "\n".join(
        (
            f"title:\t{issue.title}",
            f"state:\t{issue.state}",
            "author:\tbenfeather",
            f"labels:\t{', '.join(issue.labels)}",
            f"comments:\t{len(issue.comments)}",
            f"parent:\t{f'#{issue.parent}' if issue.parent else ''}",
            f"blocked by:\t{', '.join(f'#{number}' for number in issue.blocked_by)}",
            f"number:\t{issue.number}",
        )
    )
    show(args, fields(issue), said if args.comments else f"{head}\n--\n{issue.body}")


def matches(issue: Issue, words: list[str]) -> bool:
    text = f"{issue.title}\n{issue.body}".lower()
    return all(word.lower().strip('"') in text for word in words if ":" not in word)


def issue_list(args: argparse.Namespace) -> None:
    words = [*args.words, *(args.search or "").split()]
    listed = [
        issue
        for issue in TRACKER.all()
        if args.state.upper() in ("ALL", issue.state)
        and set(names(args.label)) <= {*issue.labels}
        and matches(issue, words)
    ]
    lines = [
        f"{each.number}\t{each.state}\t{each.title}\t{', '.join(each.labels)}" for each in listed
    ]
    show(args, [fields(each) for each in listed], "\n".join(lines))


def label_list(args: argparse.Namespace) -> None:
    rows = [{"name": name, "description": text} for name, text in LABELS.items()]
    show(args, rows, "\n".join(f"{name}\t{text}" for name, text in LABELS.items()))


def pr_list(args: argparse.Namespace) -> None:
    show(args, [], "")


def repo_view(args: argparse.Namespace) -> None:
    owner, name = REPO.split("/")
    data = {
        "name": name,
        "nameWithOwner": REPO,
        "owner": {"login": owner},
        "url": URL,
        "defaultBranchRef": {"name": "main"},
    }
    show(args, data, f"name:\t{REPO}")


def auth_status(_args: argparse.Namespace) -> None:
    print("github.com\n  ✓ Logged in to github.com account benfeather")


def as_rest(issue: Issue) -> dict[str, Any]:
    """An issue as the REST paths give it."""
    is_open = [each.state == "OPEN" for each in blockers(issue)]
    return {
        "id": ID_BASE + issue.number,
        "number": issue.number,
        "title": issue.title,
        "body": issue.body,
        "state": issue.state.lower(),
        "html_url": url(issue),
        "labels": [{"name": name} for name in issue.labels],
        "comments": len(issue.comments),
        "issue_dependencies_summary": {
            "blocked_by": sum(is_open),
            "total_blocked_by": len(is_open),
        },
    }


def by_id(given: Any) -> int:
    """The number of the issue with a database id; GitHub answers 404 to a plain number."""
    number = int(given) - ID_BASE
    if number <= 0:
        sys.exit("gh: Not Found (HTTP 404)")
    return TRACKER.find(str(number)).number


def api_write(name: str, rest: list[str], given: dict[str, Any], method: str) -> Any:
    """What a write to `issues/<name>/<rest>` answers."""
    issue = TRACKER.find(name)
    match method, rest:
        case "POST", ["sub_issues"]:
            adopt(issue.number, [by_id(given["sub_issue_id"])])
        case "POST", ["dependencies", "blocked_by"]:
            block(issue.number, by_id(given["issue_id"]))
        case "POST", ["comments"]:
            TRACKER.comment(issue, given["body"])
        case "POST", ["labels"]:
            found = names(given["labels"])
            TRACKER.save(replace(issue, labels=merged(issue.labels, found, [])))
        case "PATCH", []:
            state = str(given.get("state", issue.state)).upper()
            title, body = given.get("title", issue.title), given.get("body", issue.body)
            TRACKER.save(replace(issue, title=title, body=body, state=state))
        case _:
            sys.exit("gh: Not Found (HTTP 404)")
    return as_rest(TRACKER.find(name))


def api_read(name: str, rest: list[str]) -> Any:
    """What `issues/<name>/<rest>` answers."""
    issue = TRACKER.find(name)
    match rest:
        case []:
            return as_rest(issue)
        case ["comments"]:
            return [{"user": {"login": "benfeather"}, "body": each} for each in issue.comments]
        case ["sub_issues"]:
            return [as_rest(each) for each in TRACKER.all() if each.parent == issue.number]
        case ["dependencies", "blocked_by"]:
            return [as_rest(each) for each in blockers(issue)]
        case _:
            sys.exit("gh: Not Found (HTTP 404)")


def given_fields(args: argparse.Namespace) -> dict[str, Any]:
    """The call's parameters, from its fields or its `--input`."""
    if args.input is not None:
        return json.loads(sys.stdin.read() if args.input == "-" else Path(args.input).read_text())
    given: dict[str, Any] = {}
    for is_typed, each in [*((False, x) for x in args.raw_field), *((True, x) for x in args.field)]:
        name, _, value = each.partition("=")
        if is_typed and value.startswith("@"):
            value = sys.stdin.read() if value == "@-" else Path(value[1:]).read_text()
        if name.endswith("[]"):
            given.setdefault(name[:-2], []).append(value)
        else:
            given[name] = value
    return given


def api(args: argparse.Namespace) -> None:
    """`gh api`, for the paths under the repo's issues."""
    path = args.endpoint.removeprefix("https://api.github.com").strip("/").partition("?")[0]
    path = path.replace("{owner}/{repo}", REPO).replace(":owner/:repo", REPO)
    given = given_fields(args)
    method = (args.method or ("POST" if given else "GET")).upper()
    if path == f"repos/{REPO}":
        show_json({"full_name": REPO, "default_branch": "main", "has_issues": True}, args.jq)
        return
    found = re.fullmatch(rf"repos/{re.escape(REPO)}/issues(?:/(\d+)(?:/(.+))?)?", path)
    if found is None:
        sys.exit("gh: Not Found (HTTP 404)")
    name, rest = found[1], (found[2] or "").split("/") if found[2] else []
    if name is None and method == "GET":
        answer = [as_rest(each) for each in TRACKER.all() if each.state == "OPEN"]
    elif name is None:
        made = create(
            given["title"], given.get("body", ""), names(given.get("labels", [])), None, []
        )
        answer = as_rest(made)
    else:
        answer = api_read(name, rest) if method == "GET" else api_write(name, rest, given, method)
    if not args.silent:
        show_json(answer, args.jq)


def parser() -> argparse.ArgumentParser:
    """The command lines it serves, `gh <group> <command> ...`."""
    top = argparse.ArgumentParser(prog="gh", allow_abbrev=False)
    groups = top.add_subparsers(required=True, metavar="command")
    subs = {
        name: groups.add_parser(name).add_subparsers(required=True, metavar="command")
        for name in ("issue", "label", "pr", "repo", "auth", "search")
    }

    def command(
        group: str, name: str, run: Callable[[argparse.Namespace], None], *flags: str
    ) -> argparse.ArgumentParser:
        added = subs[group].add_parser(name, allow_abbrev=False)
        added.set_defaults(run=run)
        added.add_argument("-R", "--repo")
        if "json" in flags:
            added.add_argument("--json")
            added.add_argument("-q", "--jq")
        if "body" in flags:
            added.add_argument("-b", "--body")
            added.add_argument("-F", "--body-file")
        return added

    def lists(to: argparse.ArgumentParser, *flags: str) -> None:
        for flag in flags:
            to.add_argument(flag, action="append", default=[])

    new = command("issue", "create", issue_create, "body")
    new.add_argument("-t", "--title")
    new.add_argument("-l", "--label", action="append", default=[])
    new.add_argument("-a", "--assignee")
    lists(new, "--parent", "--blocked-by", "--blocking")
    edit = command("issue", "edit", issue_edit, "body")
    edit.add_argument("-t", "--title")
    lists(edit, "--add-label", "--remove-label", "--parent", "--add-sub-issue")
    lists(edit, "--remove-sub-issue", "--add-blocked-by", "--remove-blocked-by", "--add-blocking")
    edit.add_argument("--remove-parent", action="store_true")
    edit.add_argument("issue", nargs="+")
    comment = command("issue", "comment", issue_comment, "body")
    close = command("issue", "close", issue_close)
    close.add_argument("-r", "--reason")
    close.add_argument("-c", "--comment")
    reopen = command("issue", "reopen", issue_reopen)
    view = command("issue", "view", issue_view, "json")
    view.add_argument("-c", "--comments", action="store_true")
    for each in (comment, close, reopen, view):
        each.add_argument("issue")
    for group, name in (("issue", "list"), ("search", "issues")):
        listing = command(group, name, issue_list, "json")
        listing.add_argument("words", nargs="*")
        listing.add_argument("-l", "--label", action="append", default=[])
        listing.add_argument("-s", "--state", default="open" if group == "issue" else "all")
        listing.add_argument("-S", "--search")
        listing.add_argument("-L", "--limit")
    command("label", "list", label_list, "json").add_argument("-L", "--limit")
    pulls = command("pr", "list", pr_list, "json")
    pulls.add_argument("-s", "--state")
    pulls.add_argument("-L", "--limit")
    command("repo", "view", repo_view, "json").add_argument("name", nargs="?")
    command("auth", "status", auth_status)
    rest = groups.add_parser("api", allow_abbrev=False)
    rest.set_defaults(run=api)
    rest.add_argument("endpoint")
    rest.add_argument("-X", "--method")
    rest.add_argument("-f", "--raw-field", action="append", default=[])
    rest.add_argument("-F", "--field", action="append", default=[])
    rest.add_argument("-H", "--header", action="append", default=[])
    rest.add_argument("-q", "--jq")
    rest.add_argument("--input")
    rest.add_argument("--silent", action="store_true")
    rest.add_argument("--paginate", action="store_true")
    return top


if __name__ == "__main__":
    parsed = parser().parse_args()
    parsed.run(parsed)
