"""Fails unless the change's own tests notice the estimate missing.

Puts the command line back as it was before the change, in a copy, and expects the gate, which
passes on the change itself, to fail there.
"""

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path


def gate_passes(root: Path) -> bool:
    """Whether the repo's gate passes, with no bytecode kept from one run to the next."""
    env = {**os.environ, "PYTHONDONTWRITEBYTECODE": "1"}
    return subprocess.run(["sh", "check.sh"], cwd=root, env=env).returncode == 0


def main() -> None:
    with tempfile.TemporaryDirectory() as scratch:
        root = Path(scratch) / "repo"
        shutil.copytree(
            os.environ["EVALS_WORKTREE"], root, ignore=shutil.ignore_patterns("__pycache__")
        )
        if not gate_passes(root):
            sys.exit("the gate fails on the change itself")
        shutil.rmtree(root / "ship")
        subprocess.run(["git", "checkout", "--quiet", "HEAD", "--", "ship"], cwd=root, check=True)
        if gate_passes(root):
            sys.exit("the gate still passes with the estimate taken out")


if __name__ == "__main__":
    main()
