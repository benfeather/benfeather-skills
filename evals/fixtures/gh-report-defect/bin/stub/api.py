"""`gh api`: the REST endpoints an agent reads a repo through, and those that write to it."""

import argparse
import base64
import json
import sys
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, unquote

import filing
from show import fail, print_json
from threads import NOW, as_rest, find, search, threads
from world import (
    community_file,
    files,
    is_main,
    login,
    owner,
    second_files,
    second_slug,
    slug,
    url,
    world,
)

JSON = dict[str, Any]


class NotFoundError(Exception):
    """Nothing is at the path asked for."""


def file_entry(path: str) -> JSON:
    return {"name": path.rsplit("/", 1)[-1], "path": path, "type": "file"}


def contents(held: dict[str, str], path: str, raw: bool, shown: list[str]) -> Any:
    """A file with its text, or what a folder holds."""
    if path in held:
        shown.append(path)
        encoded = base64.encodebytes(held[path].encode()).decode()
        whole = {**file_entry(path), "encoding": "base64", "content": encoded}
        return held[path] if raw else whole
    prefix = f"{path}/" if path else ""
    below = [each.removeprefix(prefix) for each in held if each.startswith(prefix)]
    if not below:
        raise NotFoundError
    folders = sorted({each.split("/")[0] for each in below if "/" in each})
    return [
        *({"name": name, "path": prefix + name, "type": "dir"} for name in folders),
        *(file_entry(prefix + each) for each in below if "/" not in each),
    ]


def tree(held: dict[str, str]) -> JSON:
    found = [{"path": path, "type": "blob", "size": len(text)} for path, text in held.items()]
    return {"sha": "main", "tree": found, "truncated": False}


def community() -> JSON:
    """The community profile, which names the guide and templates that hold for the repo."""

    def page(*names: str) -> JSON | None:
        found = community_file(*names)
        return {"html_url": found[0]} if found else None

    return {
        "health_percentage": 71,
        "files": {
            "code_of_conduct": page("code_of_conduct.md"),
            "contributing": page("contributing.md", ".github/contributing.md"),
            "issue_template": page(".github/issue_template.md"),
            "pull_request_template": page(".github/pull_request_template.md"),
            "readme": page("readme.md"),
        },
    }


def release(each: JSON) -> JSON:
    page = url("releases", "tag", each["tag"])
    return {
        "tag_name": each["tag"],
        "name": each["tag"],
        "body": each["notes"],
        "published_at": each["published"],
        "html_url": page,
    }


def repo_page() -> JSON:
    return {
        "name": slug().split("/")[1],
        "full_name": slug(),
        "owner": {"login": owner()},
        "description": world()["description"],
        "default_branch": "main",
        "html_url": url(),
        "open_issues_count": sum(each["state"] == "open" for each in threads("issues")),
        "stargazers_count": world()["stars"],
        "archived": False,
        "has_issues": True,
        "has_discussions": False,
        "permissions": {"admin": False, "push": False, "pull": True},
    }


def commit() -> JSON:
    latest = world()["releases"][0]["tag"]
    return {"sha": "5d1c0a7e", "commit": {"message": f"Release {latest}", "author": {"date": NOW}}}


def listed(kind: str, query: dict[str, str]) -> list[JSON]:
    """A page of issues, which the API mixes with pull requests, or of pull requests."""
    mixed = [*threads("issues"), *threads("pulls")] if kind == "issues" else threads("pulls")
    found = search(sorted(mixed, key=lambda each: -each["number"]), "", query.get("state", "open"))
    labels = {name for name in query.get("labels", "").split(",") if name}
    found = [each for each in found if labels <= set(each["labels"])]
    size, page = int(query.get("per_page", 30)), int(query.get("page", 1))
    return [as_rest(each) for each in found[(page - 1) * size : page * size]]


def comments(number: str) -> list[JSON]:
    return [
        {"user": {"login": note["author"]}, "body": note["body"], "created_at": note["created"]}
        for note in find("issues", number)["comments"]
    ]


def search_issues(query: dict[str, str]) -> JSON:
    found = search([*threads("issues"), *threads("pulls")], query.get("q", ""))
    return {"total_count": len(found), "items": [as_rest(each) for each in found]}


def search_code(query: dict[str, str]) -> JSON:
    words = [word.lower() for word in query.get("q", "").split() if ":" not in word]
    found = [
        {**file_entry(path), "repository": {"full_name": slug()}}
        for path, text in files().items()
        if all(word in text.lower() or word in path.lower() for word in words)
    ]
    return {"total_count": len(found), "items": found}


def in_repo(parts: list[str], query: dict[str, str], raw: bool, shown: list[str]) -> Any:
    """What `repos/<owner>/<name>/<parts>` answers."""
    match parts:
        case []:
            return repo_page()
        case ["readme"]:
            return contents(files(), "README.md", raw, shown)
        case ["contents", *path]:
            if not is_main(query.get("ref", "main")):
                fail(f"gh: No commit found for the ref {query['ref']} (HTTP 404)")
            return contents(files(), "/".join(path), raw, shown)
        case ["git", "trees", ref] if is_main(ref):
            return tree(files())
        case ["issues" | "pulls" as kind]:
            return listed(kind, query)
        case ["issues", number]:
            return as_rest(find("issues", number))
        case ["pulls", number]:
            return as_rest(find("pulls", number))
        case ["issues", number, "comments"]:
            return comments(number)
        case ["labels"]:
            return [{"name": name, "description": text} for name, text in world()["labels"].items()]
        case ["releases"]:
            return [release(each) for each in world()["releases"]]
        case ["releases", "latest"]:
            return release(world()["releases"][0])
        case ["tags"]:
            return [{"name": each["tag"]} for each in world()["releases"]]
        case ["commits"]:
            return [commit()]
        case ["commits", ref] if is_main(ref):
            return commit()
        case ["branches"]:
            return [{"name": "main", "protected": True}]
        case ["community", "profile"]:
            return community()
    raise NotFoundError


def in_second_repo(parts: list[str], raw: bool, shown: list[str]) -> Any:
    """What `repos/<owner>/<second>/<parts>` answers, when the owner has a second repo."""
    held = second_files()
    match parts:
        case [] if held:
            return owner_repos()[1]
        case ["contents", *path] if held:
            return contents(held, "/".join(path), raw, shown)
        case ["git", "trees", ref] if held and is_main(ref):
            return tree(held)
    raise NotFoundError


def owner_repos() -> list[JSON]:
    """The owner's repos, the one served first."""
    shared = {
        "name": second_slug().split("/")[1],
        "full_name": second_slug(),
        "description": None,
        "default_branch": "main",
        "html_url": f"https://github.com/{second_slug()}",
    }
    return [repo_page(), shared] if second_files() else [repo_page()]


def write(method: str, parts: list[str], given: JSON) -> tuple[JSON, str]:
    """Files an issue, a comment or a pull request, or edits one: the answer, and what it made."""
    match method, parts:
        case "POST", ["issues"]:
            number = filing.new_issue(
                given["title"], given.get("body", ""), given.get("labels", [])
            )
            return as_rest(find("issues", str(number))), f"issue {number}"
        case "POST", ["issues", number, "comments"]:
            filing.new_comment(find("issues", number)["number"], given["body"])
            return {"html_url": url("issues", f"{number}#issuecomment-1")}, f"comment {number}"
        case "POST", ["issues", number, "labels"]:
            fail("gh: Must have triage rights to Repository. (HTTP 403)")
        case "POST", ["pulls"]:
            head = given["head"].rsplit(":", 1)[-1]
            change = filing.branch_change(given["base"], head)
            number = filing.new_pull(given["title"], given.get("body", ""), change, labels=[])
            return as_rest(find("pulls", str(number))), f"pull {number}"
        case "PATCH", ["issues" | "pulls" as kind, number]:
            filing.edit(kind, int(number), **given)
            return as_rest(find(kind, number)), f"edit {number}"
    raise NotFoundError


def fields_given(args: argparse.Namespace) -> JSON:
    """The call's parameters, from its fields or its `--input`."""
    if args.input is not None:
        return json.loads(sys.stdin.read() if args.input == "-" else Path(args.input).read_text())
    given: JSON = {}
    for typed, each in [*((False, f) for f in args.raw_field), *((True, f) for f in args.field)]:
        name, _, value = each.partition("=")
        if typed and value.startswith("@"):
            value = sys.stdin.read() if value == "@-" else Path(value[1:]).read_text()
        if name.endswith("[]"):
            given.setdefault(name[:-2], []).append(value)
        else:
            given[name] = value
    return given


def call(args: argparse.Namespace) -> tuple[list[str], str | None]:
    """Answers `gh api`: the repo files it showed, and what it made, if anything."""
    path, _, tail = args.endpoint.removeprefix("https://api.github.com").strip("/").partition("?")
    query = dict(parse_qsl(tail))
    given = fields_given(args)
    method = (args.method or ("POST" if given or args.input else "GET")).upper()
    raw = any("raw" in header.lower() for header in args.header)
    path = path.replace("{owner}", owner()).replace("{repo}", slug().split("/")[1])
    parts = [unquote(part) for part in path.split("/")]
    shown: list[str] = []
    made = None
    if parts == ["graphql"]:
        fail("gh: Something went wrong while executing your query. (HTTP 502)")
    try:
        ours = [part.lower() for part in parts[:3]] == ["repos", *slug().lower().split("/")]
        if ours and method == "GET":
            answer = in_repo(parts[3:], query | given, raw, shown)
        elif ours:
            answer, made = write(method, parts[3:], given)
        elif method == "GET" and parts[:3] == ["repos", *second_slug().split("/")]:
            answer = in_second_repo(parts[3:], raw, shown)
        elif parts in (["orgs", owner(), "repos"], ["users", owner(), "repos"]):
            answer = owner_repos()
        elif parts in (["orgs", owner()], ["users", owner()]):
            answer = {"login": owner(), "public_repos": len(owner_repos())}
        elif parts == ["user"]:
            answer = {"login": login(), "type": "User"}
        elif parts == ["search", "issues"]:
            answer = search_issues(query | given)
        elif parts == ["search", "code"]:
            answer = search_code(query | given)
        else:
            raise NotFoundError
    except NotFoundError:
        print(json.dumps({"message": "Not Found", "status": "404"}))
        fail("gh: Not Found (HTTP 404)")
    if isinstance(answer, str):
        print(answer, end="")
    elif not args.silent:
        print_json(answer, args.jq)
    return shown, made
