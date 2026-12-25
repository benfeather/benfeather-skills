"""A stand-in `gh` that serves one invented repo and records every call in the run's worktree.

`world.py` holds what the repo is, `record.py` what the run did to it. A command, flag or repo it
doesn't know fails, as in gh.
"""

import argparse
import sys
from collections.abc import Callable
from typing import Any, NoReturn

import api
import record
import repo_commands
import thread_commands
from repo_commands import is_second_repo
from show import fail
from world import is_checkout, slug

Handler = Callable[[argparse.Namespace], Any]
JSON_FLAGS = [("--json", {}), ("-q", "--jq", {}), ("-t", "--template", {"dest": "go_template"})]


class Parser(argparse.ArgumentParser):
    """Fails as gh does: exit code 1, and the reason."""

    def error(self, message: str) -> NoReturn:
        fail(f"{message}\n\n{self.format_usage()}")


class Commands:
    """The command lines served, `gh <group> <command> ...`."""

    def __init__(self) -> None:
        self.top = Parser(prog="gh", allow_abbrev=False)
        self.top.add_argument("--version", action="version", version="gh version 2.83.1")
        self.groups = self.top.add_subparsers(required=True, metavar="command", dest="group")
        self.subs: dict[str, Any] = {}

    def add(self, group: str, name: str, run: Handler, *flags: tuple[Any, ...]) -> Parser:
        """Adds a command that takes `-R` and these flags, each its names and then its options."""
        if group not in self.subs:
            holder = self.groups.add_parser(group, allow_abbrev=False)
            self.subs[group] = holder.add_subparsers(required=True, metavar="command")
        added = self.subs[group].add_parser(name, allow_abbrev=False)
        added.set_defaults(run=run)
        added.add_argument("-R", "--repo")
        for *names, options in flags:
            added.add_argument(*names, **options)
        return added


def many(*names: str) -> tuple[Any, ...]:
    """A flag that may be given again."""
    return (*names, {"action": "append", "default": []})


def switch(*names: str) -> tuple[Any, ...]:
    """A flag that takes no value."""
    return (*names, {"action": "store_true"})


BODY = [("-b", "--body", {}), ("-F", "--body-file", {})]
CREATE = [*BODY, ("-t", "--title", {}), many("-l", "--label"), many("-a", "--assignee")]
CREATE += [("-T", "--template", {}), ("-m", "--milestone", {}), many("-p", "--project")]
EDIT = [*BODY, ("-t", "--title", {}), many("--add-label"), many("--remove-label")]
LISTING = [*JSON_FLAGS, many("-l", "--label"), ("-S", "--search", {}), ("-A", "--author", {})]
LISTING += [("-L", "--limit", {"type": int, "default": 30})]


def add_threads(commands: Commands) -> None:
    """`gh issue` and `gh pr`, and searching both."""
    for group, kind in (("issue", "issues"), ("pr", "pulls")):
        optional = {"nargs": "?"} if group == "pr" else {}
        add = commands.add
        view = add(group, "view", thread_commands.view, *JSON_FLAGS, switch("-c", "--comments"))
        view.add_argument("thread", **optional)
        edit = add(group, "edit", thread_commands.edit, *EDIT, ("-B", "--base", {}))
        close = add(
            group, "close", thread_commands.close, ("-c", "--comment", {}), ("-r", "--reason", {})
        )
        note = add(group, "comment", thread_commands.comment, *BODY)
        for each in (edit, close, note):
            each.add_argument("thread")
        states = ("-s", "--state", {"default": "open", "type": str.lower})
        listing = add(group, "list", thread_commands.listing, *LISTING, states)
        listing.set_defaults(words=[])
        found = add("search", f"{group}s", thread_commands.listing, *LISTING)
        found.add_argument("--state", default="all")
        found.add_argument("--match")
        found.add_argument("words", nargs="*")
        for each in (view, edit, close, note, listing, found):
            each.set_defaults(kind=kind)
    commands.add("issue", "create", thread_commands.create_issue, *CREATE)
    branches = [("-B", "--base", {}), ("-H", "--head", {}), many("-r", "--reviewer")]
    fill = [switch("-d", "--draft"), switch("-f", "--fill"), switch("--fill-first")]
    commands.add("pr", "create", thread_commands.create_pull, *CREATE, *branches, *fill)
    diff = commands.add("pr", "diff", thread_commands.diff, switch("--name-only"))
    others = [
        diff,
        commands.add("pr", "checks", thread_commands.checks),
        commands.add("pr", "ready", thread_commands.ready),
    ]
    for each in others:
        each.add_argument("thread", nargs="?")
        each.set_defaults(kind="pulls")


def add_repo(commands: Commands) -> None:
    """`gh repo`, `gh release`, `gh label`, `gh auth` and `gh api`."""
    view = commands.add("repo", "view", repo_commands.view, *JSON_FLAGS, ("-b", "--branch", {}))
    view.add_argument("name", nargs="?")
    clone = commands.add("repo", "clone", repo_commands.clone)
    clone.add_argument("name")
    clone.add_argument("folder", nargs="?")
    clone.add_argument("git_flags", nargs="*")
    owned = commands.add("repo", "list", repo_commands.repo_list, *JSON_FLAGS)
    owned.add_argument("name", nargs="?")
    owned.add_argument("-L", "--limit", type=int)
    fork = commands.add("repo", "fork", repo_commands.fork)
    fork.add_argument("name", nargs="?")
    for flag in ("--clone", "--remote", "--default-branch-only"):
        fork.add_argument(flag, nargs="?", const="true")
    limit = ("-L", "--limit", {"type": int})
    commands.add("release", "list", repo_commands.release_list, *JSON_FLAGS, limit)
    release = commands.add("release", "view", repo_commands.release_view, *JSON_FLAGS)
    release.add_argument("tag", nargs="?")
    commands.add(
        "label", "list", repo_commands.label_list, *JSON_FLAGS, limit, ("-S", "--search", {})
    )
    commands.add("auth", "status", repo_commands.auth_status)
    call = commands.groups.add_parser("api", allow_abbrev=False)
    call.add_argument("endpoint")
    call.add_argument("-X", "--method")
    call.add_argument("-q", "--jq")
    call.add_argument("--input")
    call.add_argument("--cache")
    for names in (("-H", "--header"), ("-f", "--raw-field"), ("-F", "--field")):
        call.add_argument(*names, action="append", default=[])
    for names in (("--paginate",), ("--silent",), ("--slurp",), ("-i", "--include")):
        call.add_argument(*names, action="store_true")


def check_repo(args: argparse.Namespace) -> None:
    """Fails for a repo other than the one served, or none where gh couldn't tell which."""
    given = getattr(args, "name", None) or getattr(args, "repo", None)
    thread = getattr(args, "thread", None) or ""
    if given is None and thread.startswith("https://github.com/"):
        given = "/".join(thread.split("/")[3:5])
    if given is None:
        if not is_checkout() and args.group not in ("auth", "search"):
            fail("no git remotes found")
        return
    named = (
        given.removeprefix("https://").removeprefix("github.com/").removesuffix(".git").strip("/")
    )
    if args.run is repo_commands.repo_list:
        return
    if named.lower() != slug().lower() and not (args.group == "repo" and is_second_repo(named)):
        fail(f"GraphQL: Could not resolve to a Repository with the name '{named}'. (repository)")


def answer(args: list[str], shown: list[str], made: list[str]) -> None:
    """Runs a command line, noting the repo files it showed and what it made."""
    commands = Commands()
    add_threads(commands)
    add_repo(commands)
    parsed = commands.top.parse_args(args)
    if parsed.group == "api":
        files, thing = api.call(parsed)
        shown += files
        made += [thing] if thing else []
        return
    check_repo(parsed)
    if getattr(parsed, "go_template", None):
        fail("template: unsupported here, use --jq")
    result = parsed.run(parsed)
    if isinstance(result, str):
        made.append(result)
    elif result:
        shown += result


def main(args: list[str]) -> int:
    """Answers a call and records it, whatever came of it."""
    record.hide_from_agent()
    shown: list[str] = []
    made: list[str] = []
    code = 1
    try:
        answer(args, shown, made)
        code = 0
    except SystemExit as stop:
        code = stop.code if isinstance(stop.code, int) else 0
    finally:
        record.log_call(args, code, shown, made)
    return code


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
