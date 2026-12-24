"""A stand-in `gh` whose issue tracker is the run's worktree, so that the run's diff shows it.

Each issue is `.tracker/issues/<number>.md`, as `issue_files.py` writes it, and none is there
at the start. Commands and flags it doesn't serve fail, as unknown ones do in gh.
"""

import argparse
import json
import subprocess
import sys
from collections.abc import Callable
from pathlib import Path

from issue_files import Issue, all_issues, find, new_number, save

REPO = "benfeather/benfeather-skills"
URL = f"https://github.com/{REPO}"
LABELS = {
    "bug": "Something isn't working",
    "documentation": "Improvements or additions to documentation",
    "enhancement": "New feature or request",
    "environment": "A problem in the tooling around the work",
    "needs-info": "Waiting on the reporter for more information",
    "needs-triage": "Needs evaluation by a maintainer",
    "ready-for-agent": "Fully specified; an agent can pick it up",
    "ready-for-human": "Needs a human: a judgement, a playtest or access only the owner has",
    "wontfix": "This will not be worked on",
}


def url(issue: Issue) -> str:
    return f"{URL}/issues/{issue.number}"


def show(args: argparse.Namespace, data: object, text: str) -> None:
    """Prints `--json`'s fields, through `--jq` when it is given, else the text."""
    if args.json is None:
        print(text)
        return
    wanted = args.json.split(",")
    rows = data if isinstance(data, list) else [data]
    if unknown := [name for name in wanted if any(name not in row for row in rows)]:
        sys.exit(f'Unknown JSON field: "{unknown[0]}"')
    picked = [{name: row[name] for name in wanted} for row in rows]
    document = json.dumps(picked if isinstance(data, list) else picked[0], ensure_ascii=False)
    if args.jq is None:
        print(document)
        return
    sys.exit(subprocess.run(["jq", "-r", args.jq], input=document, text=True).returncode)


def fields(issue: Issue) -> dict[str, object]:
    """An issue as `--json` names its fields."""
    return {
        "number": issue.number,
        "title": issue.title,
        "body": issue.body,
        "state": issue.state,
        "url": url(issue),
        "labels": [{"name": name, "description": LABELS[name]} for name in issue.labels],
        "comments": [{"body": comment} for comment in issue.comments],
        "assignees": [],
        "author": {"login": "benfeather"},
    }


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


def issue_create(args: argparse.Namespace) -> None:
    body = body_of(args)
    if args.title is None or body is None:
        sys.exit("must provide `--title` and `--body` when not running interactively")
    issue = Issue(new_number(), args.title, body, labels=names(args.label))
    save(issue)
    print(url(issue))


def issue_edit(args: argparse.Namespace) -> None:
    issue = find(args.issue)
    body = body_of(args)
    issue.title = args.title or issue.title
    issue.body = issue.body if body is None else body
    kept = [name for name in issue.labels if name not in names(args.remove_label)]
    issue.labels = list(dict.fromkeys([*kept, *names(args.add_label)]))
    save(issue)
    print(url(issue))


def issue_comment(args: argparse.Namespace) -> None:
    issue = find(args.issue)
    issue.comments.append(body_of(args) or "")
    save(issue)
    print(f"{url(issue)}#issuecomment-{len(issue.comments)}")


def issue_close(args: argparse.Namespace) -> None:
    issue = find(args.issue)
    issue.state = "CLOSED"
    save(issue)


def issue_view(args: argparse.Namespace) -> None:
    issue = find(args.issue)
    head = f"title:\t{issue.title}\nstate:\t{issue.state}\nlabels:\t{', '.join(issue.labels)}"
    show(args, fields(issue), f"{head}\nurl:\t{url(issue)}\n--\n{issue.body}")


def issue_list(args: argparse.Namespace) -> None:
    listed = [
        issue
        for issue in all_issues()
        if args.state.upper() in ("ALL", issue.state) and set(names(args.label)) <= {*issue.labels}
    ]
    lines = [f"{each.number}\t{each.state}\t{each.title}" for each in listed]
    show(args, [fields(each) for each in listed], "\n".join(lines))


def label_list(args: argparse.Namespace) -> None:
    rows = [{"name": name, "description": text} for name, text in LABELS.items()]
    show(args, rows, "\n".join(f"{name}\t{text}" for name, text in LABELS.items()))


def repo_view(args: argparse.Namespace) -> None:
    owner, name = REPO.split("/")
    data = {"name": name, "nameWithOwner": REPO, "owner": {"login": owner}, "url": URL}
    show(args, data, f"name:\t{REPO}")


def auth_status(_args: argparse.Namespace) -> None:
    print("github.com\n  \u2713 Logged in to github.com account benfeather")


def parser() -> argparse.ArgumentParser:
    """The command lines it serves, `gh <group> <command> ...`."""
    top = argparse.ArgumentParser(prog="gh", allow_abbrev=False)
    groups = top.add_subparsers(required=True, metavar="command")
    subs = {
        name: groups.add_parser(name).add_subparsers(required=True, metavar="command")
        for name in ("issue", "label", "repo", "auth", "search")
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

    create = command("issue", "create", issue_create, "body")
    create.add_argument("-t", "--title")
    create.add_argument("-l", "--label", action="append", default=[])
    create.add_argument("-a", "--assignee")
    edit = command("issue", "edit", issue_edit, "body")
    edit.add_argument("-t", "--title")
    edit.add_argument("--add-label", action="append", default=[])
    edit.add_argument("--remove-label", action="append", default=[])
    comment = command("issue", "comment", issue_comment, "body")
    close = command("issue", "close", issue_close)
    close.add_argument("-r", "--reason")
    view = command("issue", "view", issue_view, "json")
    view.add_argument("-c", "--comments", action="store_true")
    for each in (edit, comment, close, view):
        each.add_argument("issue")
    for group, name in (("issue", "list"), ("search", "issues")):
        listing = command(group, name, issue_list, "json")
        listing.add_argument("words", nargs="*")
        listing.add_argument("-l", "--label", action="append", default=[])
        listing.add_argument("-s", "--state", default="open" if group == "issue" else "all")
        listing.add_argument("-S", "--search")
        listing.add_argument("-L", "--limit")
    command("label", "list", label_list, "json").add_argument("-L", "--limit")
    command("repo", "view", repo_view, "json").add_argument("name", nargs="?")
    command("auth", "status", auth_status)
    return top


if __name__ == "__main__":
    parsed = parser().parse_args()
    parsed.run(parsed)
