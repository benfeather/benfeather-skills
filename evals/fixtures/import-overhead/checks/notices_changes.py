"""Fails when an engine run would start on an import older than its asset."""

import sys
import tempfile
from pathlib import Path

from game_project import make_project, md5
from worktree import driver, install


def expect(state: str, root: Path, when: str) -> None:
    """Fails unless two engine runs in a row both find the import cache in `state`."""
    for run in ("first", "second"):
        found, _ = driver("engine_ready.ts", root)
        if found != state:
            sys.exit(f"{when}, the {run} engine run finds the import cache {found}, not {state}")


def main() -> None:
    install()
    with tempfile.TemporaryDirectory() as scratch:
        root = Path(scratch) / "arrived-changed"
        make_project(root, {"hero.glb": md5(b"old hero"), "tree.glb": md5(b"tree")})
        (root / "hero.glb").write_bytes(b"new hero")
        (root / "tree.glb").write_bytes(b"tree")
        expect("stale", root, "in a new worktree with an asset changed since its import")

        root = Path(scratch) / "changed-later"
        make_project(root, {"hero.glb": md5(b"old hero"), "tree.glb": md5(b"tree")})
        (root / "hero.glb").write_bytes(b"old hero")
        (root / "tree.glb").write_bytes(b"tree")
        expect("current", root, "in a new worktree with nothing changed")
        (root / "hero.glb").write_bytes(b"new hero")
        expect("stale", root, "after an asset is written again")


if __name__ == "__main__":
    main()
