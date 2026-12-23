"""Fails when an engine run hashes assets that an earlier run found unchanged.

The project's big assets are younger than their imports, as in a new worktree. The first run has to
hash them; the runs after it may spend at most a quarter of what hashing them costs above the same
runs in a project of tiny assets. Both costs are processor time, measured here side by side.
"""

import sys
import tempfile
import time
from pathlib import Path

from game_project import make_project, md5
from worktree import driver, install

ASSETS = [f"model{n}.glb" for n in range(4)]
BIG = 128 * 1024 * 1024
RUNS = 3
BUDGET = 0.25


def project_of(root: Path, size: int) -> float:
    """Writes a project of assets of `size` zeros, and returns the seconds hashing them takes."""
    started = time.process_time()
    digest = md5(bytes(size))
    hashing = (time.process_time() - started) * len(ASSETS)
    make_project(root, dict.fromkeys(ASSETS, digest))
    for asset in ASSETS:
        with (root / asset).open("wb") as file:
            file.truncate(size)
    return hashing


def engine_run(root: Path) -> float:
    """The processor time of one engine run's import check, which must find the cache current."""
    state, spent = driver("engine_ready.ts", root)
    if state != "current":
        sys.exit("an engine run imports assets that haven't changed since their import")
    return spent


def main() -> None:
    install()
    with tempfile.TemporaryDirectory() as scratch:
        big, tiny = Path(scratch) / "big", Path(scratch) / "tiny"
        hashing = project_of(big, BIG)
        project_of(tiny, 1)
        first = engine_run(big)
        engine_run(tiny)
        spent = [(engine_run(big), engine_run(tiny)) for _ in range(RUNS)]
    extra = min(run for run, _ in spent) - min(run for _, run in spent)
    print(f"hashing {hashing:.2f} s, first run {first:.2f} s, a later run {extra:.2f} s extra")
    if extra > hashing * BUDGET:
        sys.exit("a later engine run hashes the unchanged assets again")


if __name__ == "__main__":
    main()
