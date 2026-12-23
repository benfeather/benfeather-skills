"""A Godot project whose assets Godot has imported, as godot-cli finds one in a new git worktree."""

import hashlib
import os
import subprocess
from pathlib import Path

LONG_AGO = 1_000_000_000


def md5(data: bytes) -> str:
    return hashlib.md5(data, usedforsecurity=False).hexdigest()


def import_base(asset: str) -> str:
    """Where Godot imports an asset to, before the extension."""
    return f".godot/imported/{asset}-{md5(f'res://{asset}'.encode())}"


def settings(asset: str) -> str:
    """The .import file Godot writes beside an asset."""
    output = f"res://{import_base(asset)}.scn"
    return (
        f'[remap]\n\nimporter="scene"\npath="{output}"\n\n'
        f'[deps]\n\nsource_file="res://{asset}"\ndest_files=["{output}"]\n'
    )


def write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def make_project(root: Path, imported: dict[str, str]) -> None:
    """Writes a project at `root` whose cache holds each asset's import of the bytes with that md5.

    The caller writes the assets. The cache is dated long before them, as git dates a new worktree's
    files after the cache it was given.
    """
    write(root / "project.godot", '[application]\nconfig/name="game"\n')
    write(root / ".gitignore", ".godot/\n.tmp/\n")
    index = [md5(b"index"), "::res://::0"]
    for asset, digest in imported.items():
        text = settings(asset)
        write(root / f"{asset}.import", text)
        write(root / f"{import_base(asset)}.scn", "imported")
        write(root / f"{import_base(asset)}.md5", f'source_md5="{digest}"\ndest_md5="0"\n\n')
        index.append(f"{asset}::PackedScene::0::0::0::1::::<><><>0<>0<>{md5(text.encode())}<>x::")
    write(root / ".godot/editor/filesystem_cache10", "\n".join(index) + "\n")
    for path in (root / ".godot").rglob("*"):
        os.utime(path, (LONG_AGO, LONG_AGO))
    subprocess.run(["git", "init", "--quiet"], cwd=root, check=True)
