"""The one GitHub repo the stand-in serves, read from the fixture's `bin/world/`.

`world.json` holds what GitHub would know: the repo, its labels, releases, issues and pull
requests, and who is logged in. The repo's files are the folder `files/`, or, when the run's
worktree is itself a checkout of the repo (`"checkout": true`), that worktree's `main`.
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
    root = FOLDER / "files"
    found = sorted(path for path in root.rglob("*") if path.is_file())
    return {path.relative_to(root).as_posix(): path.read_text() for path in found}


def is_main(ref: str) -> bool:
    """Whether a ref names the files served: `main`, or the latest release cut from it."""
    releases = world()["releases"]
    return ref in ("main", "HEAD", "refs/heads/main", *(each["tag"] for each in releases[:1]))
