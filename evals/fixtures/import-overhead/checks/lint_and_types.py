"""Fails unless the repo's own lint and typecheck pass."""

import subprocess
import sys

from worktree import WORKTREE, install


def main() -> None:
    install()
    for step in ("lint", "typecheck"):
        if subprocess.run(["bun", "run", step], cwd=WORKTREE).returncode != 0:
            sys.exit(f"bun run {step} fails")


if __name__ == "__main__":
    main()
