"""`gh issue`, `gh pr` and `gh search issues|prs`."""

import argparse
import re
import sys
from pathlib import Path

import filing
import record
from show import fail, show
from threads import Thread, as_fields, as_text, find, link, search, threads
from world import git, is_checkout, slug, url


def body_of(args: argparse.Namespace) -> str | None:
    """The body given by `--body` or `--body-file`, where `-` is stdin."""
    if args.body_file is None:
        return args.body
    if args.body_file == "-":
        return sys.stdin.read()
    path = Path(args.body_file)
    if not path.is_file():
        fail(f"open {path}: no such file or directory")
    return path.read_text()


def create_issue(args: argparse.Namespace) -> str:
    body = body_of(args)
    if args.title is None or body is None:
        fail("must provide `--title` and `--body` when not running interactively")
    number = filing.new_issue(args.title, body, args.label)
    print(f"\nCreating issue in {slug()}\n", file=sys.stderr)
    print(url("issues", number))
    return f"issue {number}"


def current_branch() -> str:
    name = git("branch", "--show-current").strip()
    if not name:
        fail("could not determine the current branch: not on any branch")
    return name


def create_pull(args: argparse.Namespace) -> str:
    if not is_checkout():
        fail("no git remotes found")
    head = (args.head or current_branch()).rsplit(":", 1)[-1]
    change = filing.branch_change(args.base or "main", head)
    subject, _, rest = change["commits"][0].partition("\n")
    title = args.title or (subject if args.fill or args.fill_first else None)
    body = body_of(args)
    body = rest.strip() if body is None and (args.fill or args.fill_first) else body
    if title is None or body is None:
        fail(
            "must provide `--title` and `--body` (or `--fill` or `fill-first` or `--fillverbose`) "
            "when not running interactively"
        )
    labels = filing.check_labels(args.label)
    number = filing.new_pull(title, body, change, labels=labels, draft=args.draft)
    print(
        f"\nCreating pull request for {head} into {args.base or 'main'} in {slug()}\n",
        file=sys.stderr,
    )
    print(url("pull", number))
    return f"pull {number}"


def comment(args: argparse.Namespace) -> str:
    thread = find(args.kind, args.thread)
    body = body_of(args)
    if body is None:
        fail("flags required when not running interactively: `--body` or `--body-file`")
    filing.new_comment(thread["number"], body)
    print(f"{link(thread)}#issuecomment-{4100200300 + len(record.filed()['comments'])}")
    return f"comment {thread['number']}"


def edit(args: argparse.Namespace) -> str:
    thread = find(args.kind, args.thread)
    removed = filing.check_labels(args.remove_label)
    kept = [name for name in thread["labels"] if name not in removed]
    labels = list(dict.fromkeys([*kept, *filing.check_labels(args.add_label)]))
    filing.edit(args.kind, thread["number"], title=args.title, body=body_of(args), labels=labels)
    print(link(thread))
    return f"edit {thread['number']}"


def close(args: argparse.Namespace) -> str:
    thread = find(args.kind, args.thread)
    if args.comment:
        filing.new_comment(thread["number"], args.comment)
    filing.edit(args.kind, thread["number"], state="closed")
    print(f"✓ Closed #{thread['number']} ({thread['title']})", file=sys.stderr)
    return f"close {thread['number']}"


def ready(args: argparse.Namespace) -> str:
    thread = find(args.kind, args.thread or current_branch())
    filing.edit(args.kind, thread["number"], draft=False)
    return f"edit {thread['number']}"


def pull_named(given: str | None) -> Thread:
    """The pull request a number, URL or branch names, or the current branch's."""
    branch = given or current_branch()
    for each in threads("pulls"):
        if each.get("head") == branch and each["state"] == "open":
            return each
    if not re.search(r"\d+/?$", branch):
        fail(f'no pull requests found for branch "{branch}"')
    return find("pulls", branch)


def view(args: argparse.Namespace) -> None:
    pulls = args.kind == "pulls"
    thread = pull_named(args.thread) if pulls else find(args.kind, args.thread)
    show(args, as_fields(thread), as_text(thread, args.comments))


def diff(args: argparse.Namespace) -> None:
    thread = pull_named(args.thread)
    if args.name_only:
        print("\n".join(thread.get("files", [])))
    else:
        print(thread.get("patch", ""), end="")


def checks(args: argparse.Namespace) -> None:
    fail(f"no checks reported on the '{pull_named(args.thread).get('head')}' branch")


def listing(args: argparse.Namespace) -> None:
    query = " ".join([*args.words, args.search or ""])
    found = search(threads(args.kind), query, args.state)
    labels = {name.lower() for each in args.label for name in each.split(",")}
    found = [each for each in found if labels <= set(map(str.lower, each["labels"]))]
    if args.author:
        found = [each for each in found if each["author"] == args.author]
    found = found[: args.limit]
    rows = [as_fields(each) for each in found]
    if args.group == "search":
        rows = [{**row, "repository": {"nameWithOwner": slug()}} for row in rows]
    prefix = f"{slug()}\t" if args.group == "search" else ""
    lines = [
        f"{prefix}{each['number']}\t{each['state'].upper()}\t{each['title']}\t"
        f"{', '.join(each['labels'])}\t{each['created']}"
        for each in found
    ]
    show(args, rows, "\n".join(lines))
