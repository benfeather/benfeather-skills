"""The one GitHub repo the stand-in serves, read from the fixture's `bin/world/`.

`world.json` holds what GitHub would know: the repo, its labels, releases, issues and pull
requests, and who is logged in. The repo's files are the folder `files/`, or, when the run's
worktree is itself a checkout of the repo (`"checkout": true`), that worktree's `main`. A folder
`second-files/` is another repo of the owner's, named by `"second"`. When that is `.github`, its
guide and templates stand in for those the repo lacks, as on GitHub.
"""

import json
import os
import subprocess
from functools import cache
from pathlib import Path
from typing import Any

WORKTREE = Path(os.environ["EVALS_WORKTREE"])
FOLDER = Path(os.environ["GH_WORLD"])


@cache
def world() -> dict[str, Any]:
    """`world.json`, as written."""
    return json.loads((FOLDER / "world.json").read_text())


def slug() -> str:
    """The repo's `owner/name`."""
    return world()["repo"]


def owner() -> str:
    """The account the repo belongs to."""
    return slug().split("/")[0]


def login() -> str:
    """The account `gh` is logged in to."""
    return world()["login"]


def url(*parts: object) -> str:
    """A page of the repo on github.com."""
    return "/".join(["https://github.com", slug(), *map(str, parts)])


def is_checkout() -> bool:
    """Whether the run's worktree is a checkout of the repo itself."""
    return world().get("checkout", False)


def git(*args: str, cwd: Path = WORKTREE) -> str:
    """A git command's output; a failure raises."""
    done = subprocess.run(["git", "-C", cwd, *args], check=True, capture_output=True, text=True)
    return done.stdout


@cache
def files() -> dict[str, str]:
    """The text of each file on the repo's `main`, by path."""
    if is_checkout():
        paths = git("ls-tree", "-r", "--name-only", "main").splitlines()
        return {path: git("show", f"main:{path}") for path in paths}
    return folder_files("files")


@cache
def second_files() -> dict[str, str]:
    """The text of each file in the owner's second repo, by path; none without one."""
    return folder_files("second-files")


def second_slug() -> str:
    """The second repo's `owner/name`, whether or not there is one."""
    return f"{owner()}/{world().get('second', '.github')}"


def folder_files(name: str) -> dict[str, str]:
    root = FOLDER / name
    found = sorted(path for path in root.rglob("*") if path.is_file())
    return {path.relative_to(root).as_posix(): path.read_text() for path in found}


def community_file(*names: str) -> tuple[str, str] | None:
    """The page and text of the first file by one of these lowercase paths, the repo's own first."""
    shared = second_files() if second_slug().endswith("/.github") else {}
    for repo, held in ((slug(), files()), (second_slug(), shared)):
        for path, text in held.items():
            if path.lower() in names:
                return f"https://github.com/{repo}/blob/main/{path}", text
    return None


def is_main(ref: str) -> bool:
    """Whether a ref names the files served: `main`, or the latest release cut from it."""
    releases = world()["releases"]
    return ref in ("main", "HEAD", "refs/heads/main", *(each["tag"] for each in releases[:1]))
