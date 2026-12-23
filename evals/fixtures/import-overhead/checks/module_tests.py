"""Fails unless the import cache's and the memory watch's tests pass, as the run left them."""

import subprocess
import sys

from worktree import WORKTREE, install

TESTS = {
    "engine-runtime": ["tests/memory-watch.test.ts"],
    "godot-cli": ["tests/import/stale-edges.test.ts", "tests/import/state.test.ts"],
}


def main() -> None:
    install()
    for package, files in TESTS.items():
        vitest = ["bun", "--bun", "vitest", "run", *files]
        if subprocess.run(vitest, cwd=WORKTREE / "packages" / package).returncode != 0:
            sys.exit(f"{package}'s tests fail")


if __name__ == "__main__":
    main()
