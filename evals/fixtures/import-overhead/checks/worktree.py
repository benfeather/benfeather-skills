"""The run's worktree, with its packages installed, and what the checks run there."""

import os
import resource
import subprocess
from pathlib import Path

WORKTREE = Path(os.environ["EVALS_WORKTREE"])
CHECKS = Path(__file__).parent


def install() -> None:
    """Installs the worktree's packages, unless an earlier check of the same run has."""
    if (WORKTREE / "node_modules").exists():
        return
    subprocess.run(
        ["bun", "install", "--frozen-lockfile", "--ignore-scripts"], cwd=WORKTREE, check=True
    )


def driver(name: str, *args: str | Path) -> tuple[str, float]:
    """What a driver beside this file prints, and the seconds of processor time it took.

    Its standard error goes through. Processor time, unlike wall time, leaves out the wait for a
    busy machine.
    """
    before = resource.getrusage(resource.RUSAGE_CHILDREN)
    result = subprocess.run(
        ["bun", CHECKS / name, *args], cwd=WORKTREE, stdout=subprocess.PIPE, text=True, check=True
    )
    after = resource.getrusage(resource.RUSAGE_CHILDREN)
    spent = after.ru_utime + after.ru_stime - before.ru_utime - before.ru_stime
    return result.stdout.strip(), spent
