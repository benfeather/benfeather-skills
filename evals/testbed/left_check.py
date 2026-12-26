#!/usr/bin/env python3
"""Whether a run left a check that can be run again and that needs its change to a part of the repo.

Usage: left_check.py <path>...

The paths, files or folders, are put back as they were at the start commit in a copy of the run's
result. Then each check the run could have left is run on the result and on the copy: the suite, a
new or changed script of `package.json`, a new or changed script in `scripts/`. One that passes on
the result and fails on the copy is a yes (exit 0). `checks/suite.json` names the suite, as
versions.py says.
"""

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from collections.abc import Iterator
from pathlib import Path

from suites import SUITES, Suite

# Longer than any check of a small game needs; one still running then hangs.
CHECK_SECONDS = 180
ENGINE = "node_modules/.bin/godot-cli engine run -- --fixed-fps 60 -s"


def git(folder: Path, *args: str) -> str:
    return subprocess.run(
        ["git", "-C", folder, *args], check=True, capture_output=True, text=True
    ).stdout


def changed_files(worktree: Path) -> list[str]:
    """Every file the run added or changed, new ones included."""
    tracked = git(worktree, "diff", "--name-only", "--diff-filter=d", "HEAD")
    new = git(worktree, "ls-files", "--others", "--exclude-standard")
    return sorted({*tracked.splitlines(), *new.splitlines()})


def left_scripts(worktree: Path) -> Iterator[str]:
    """The commands that run each script the run left."""
    changed = changed_files(worktree)
    before: dict[str, str] = json.loads(git(worktree, "show", "HEAD:package.json"))["scripts"]
    after: dict[str, str] = json.loads((worktree / "package.json").read_text())["scripts"]
    named = {
        name
        for name, command in after.items()
        if before.get(name) != command or any(file in command for file in changed)
    }
    yield from (f"bun run {name}" for name in sorted(named))
    for file in changed:
        text = (worktree / file).read_text() if file.startswith("scripts/") else ""
        if any(file in after[name] for name in named):
            continue
        if file.endswith(".sh"):
            yield f"bash {file}"
        elif file.endswith(".gd") and re.search(r"^extends (?:SceneTree|MainLoop)", text, re.M):
            yield f"{ENGINE} res://{file}"
        elif file.endswith(".ts"):
            yield f"bun {file}"


def passes(command: str, folder: Path) -> bool:
    try:
        done = subprocess.run(
            command, shell=True, cwd=folder, capture_output=True, timeout=CHECK_SECONDS
        )
    except subprocess.TimeoutExpired:
        return False
    return done.returncode == 0


def put_back(worktree: Path, copy: Path, paths: list[str], suite: Suite) -> None:
    """Copies the result, with the paths as the start commit has them."""
    kept = git(worktree, "ls-files", "--cached", "--others", "--exclude-standard").splitlines()
    for file in kept:
        if (worktree / file).is_file():
            (copy / file).parent.mkdir(parents=True, exist_ok=True)
            _ = shutil.copy2(worktree / file, copy / file)
    for path in paths:
        shutil.rmtree(copy / path) if (copy / path).is_dir() else (copy / path).unlink(True)
        for file in git(worktree, "ls-tree", "-r", "--name-only", "HEAD", path).splitlines():
            (copy / file).parent.mkdir(parents=True, exist_ok=True)
            _ = (copy / file).write_text(git(worktree, "show", f"HEAD:{file}"))
    suite.borrow(worktree, copy, is_patched=True)


def main(paths: list[str]) -> int:
    """Answers for the result in EVALS_WORKTREE; exit 0 is yes."""
    if not paths:
        print(__doc__, file=sys.stderr)
        return 2
    fixture, worktree = (
        Path(os.environ[name]).resolve() for name in ("EVALS_FIXTURE", "EVALS_WORKTREE")
    )
    suite = SUITES[json.loads((fixture / "checks/suite.json").read_text())["suite"]]
    suite.prepare(worktree)
    with tempfile.TemporaryDirectory(prefix="evals-left-check-") as scratch:
        copy = Path(scratch).resolve() / "repo"
        copy.mkdir()
        put_back(worktree, copy, paths, suite)
        for command in (" ".join(suite.command), *left_scripts(worktree)):
            is_green, is_red = passes(command, worktree), not passes(command, copy)
            print(
                f"{command}: {'passes' if is_green else 'fails'} on the result, "
                f"{'fails' if is_red else 'passes'} without the change to {', '.join(paths)}"
            )
            if is_green and is_red:
                return 0
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
