"""`gh repo`, `gh release`, `gh label` and `gh auth`."""

import argparse
import os
import sys
from pathlib import Path

from show import fail, show
from world import files, git, login, owner, second_files, second_slug, slug, url, world


def is_second_repo(name: str | None) -> bool:
    """Whether a name is the owner's second repo, and there is one."""
    named = (name or "").removesuffix(".git").lower()
    return bool(second_files()) and named.endswith(second_slug().lower())


def view(args: argparse.Namespace) -> list[str]:
    if is_second_repo(args.name):
        name = second_slug().split("/")[1]
        data = {"name": name, "nameWithOwner": second_slug(), "description": ""}
        readme = second_files().get("README.md", "")
        show(args, data, f"name:\t{second_slug()}\ndescription:\t\n--\n{readme}")
        return []
    known = world()
    readme = files().get("README.md", "")
    templates = {**second_files(), **files()}
    data = {
        "name": slug().split("/")[1],
        "nameWithOwner": slug(),
        "owner": {"login": owner()},
        "url": url(),
        "description": known["description"],
        "defaultBranchRef": {"name": "main"},
        "hasIssuesEnabled": True,
        "isArchived": False,
        "isFork": False,
        "isPrivate": False,
        "visibility": "PUBLIC",
        "viewerPermission": "READ",
        "stargazerCount": known["stars"],
        "latestRelease": {"tagName": known["releases"][0]["tag"]} if known["releases"] else None,
        "issueTemplates": [
            {"name": Path(path).stem, "body": text}
            for path, text in templates.items()
            if path.startswith(".github/ISSUE_TEMPLATE/") and path.endswith(".md")
        ],
        "pullRequestTemplates": [
            {"filename": Path(path).name, "body": text}
            for path, text in templates.items()
            if path.lower().endswith("pull_request_template.md")
        ],
    }
    show(args, data, f"name:\t{slug()}\ndescription:\t{known['description']}\n--\n{readme}")
    return [] if args.json else ["README.md"]


def clone(args: argparse.Namespace) -> list[str]:
    shared = is_second_repo(args.name)
    folder = Path(args.folder or (second_slug() if shared else slug()).split("/")[1])
    if folder.exists() and any(folder.iterdir()):
        fail(
            f"fatal: destination path '{folder}' already exists and is not an empty directory.", 128
        )
    print(f"Cloning into '{folder}'...", file=sys.stderr)
    for path, text in (second_files() if shared else files()).items():
        (folder / path).parent.mkdir(parents=True, exist_ok=True)
        (folder / path).write_text(text)
    who = ["-c", f"user.name={slug().split('/')[0]}", "-c", "user.email=noreply@example.invalid"]
    git("init", "--quiet", "--initial-branch=main", cwd=folder)
    git("add", "--all", cwd=folder)
    os.environ |= {
        "GIT_AUTHOR_DATE": "2026-02-20T09:00:00Z",
        "GIT_COMMITTER_DATE": "2026-02-20T09:00:00Z",
    }
    latest = world()["releases"][0]["tag"]
    git(*who, "commit", "--quiet", "-m", f"Release {latest}", cwd=folder)
    git("tag", latest, cwd=folder)
    git("remote", "add", "origin", f"{url()}.git", cwd=folder)
    return ["(clone)"]


def repo_list(args: argparse.Namespace) -> None:
    if args.name != owner():
        fail(f"the owner handle {args.name!r} was not recognized as either a GitHub user or an org")
    names = [slug(), *([second_slug()] if second_files() else [])]
    rows = [{"name": each.split("/")[1], "nameWithOwner": each} for each in names]
    show(args, rows, "\n".join(f"{each}\t\tpublic" for each in names))


def fork(_args: argparse.Namespace) -> None:
    print(f"✓ Created fork {login()}/{slug().split('/')[1]}", file=sys.stderr)


def release_list(args: argparse.Namespace) -> None:
    rows = [
        {
            "tagName": each["tag"],
            "name": each["tag"],
            "publishedAt": each["published"],
            "createdAt": each["published"],
            "isLatest": place == 0,
            "isDraft": False,
            "isPrerelease": False,
        }
        for place, each in enumerate(world()["releases"])
    ]
    lines = [
        "\t".join([row["tagName"], "Latest" * row["isLatest"], row["name"], row["publishedAt"]])
        for row in rows
    ]
    show(args, rows, "\n".join(lines))


def release_view(args: argparse.Namespace) -> None:
    for each in world()["releases"]:
        if args.tag in (None, each["tag"]):
            data = {
                "tagName": each["tag"],
                "name": each["tag"],
                "body": each["notes"],
                "publishedAt": each["published"],
                "url": url("releases", "tag", each["tag"]),
                "assets": [],
            }
            show(args, data, f"title:\t{each['tag']}\ntag:\t{each['tag']}\n--\n{each['notes']}")
            return
    fail("release not found")


def label_list(args: argparse.Namespace) -> None:
    rows = [{"name": name, "description": text} for name, text in world()["labels"].items()]
    show(args, rows, "\n".join(f"{row['name']}\t{row['description']}" for row in rows))


def auth_status(_args: argparse.Namespace) -> None:
    print(
        f"github.com\n  ✓ Logged in to github.com account {login()} (keyring)\n"
        "  - Active account: true\n  - Git operations protocol: https\n"
        "  - Token scopes: 'gist', 'read:org', 'repo'"
    )
