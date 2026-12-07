#!/usr/bin/env python3
"""Builds a Godot project of incompressible LFS PNGs, committed, for timing godot-dev's gate.

Usage: lfs-fixture.py DIR [COUNT] [SIDE]
       lfs-fixture.py --replace PNG [SIDE]

DIR gets a git repository whose COUNT PNGs (default 2100) each hold SIDE x SIDE random RGB pixels
(default DEFAULT_SIDE, about 1 MB), tracked by Git LFS. Import it with `godot-dev setup` afterwards.
--replace overwrites one PNG with new random pixels, for a one-texture commit.
"""

import os
import struct
import subprocess
import sys
import zlib
from pathlib import Path

# Pixels a side: about 1 MB of incompressible RGB per PNG.
DEFAULT_SIDE = 580


def chunk(kind: bytes, data: bytes) -> bytes:
    """One PNG chunk: length, type, data and CRC."""
    return (
        struct.pack(">I", len(data))
        + kind
        + data
        + struct.pack(">I", zlib.crc32(kind + data))
    )


def random_png(side: int) -> bytes:
    """A PNG of random RGB pixels, which zlib can't shrink."""
    rows = b"".join(b"\0" + os.urandom(side * 3) for _ in range(side))
    header = struct.pack(">IIBBBBB", side, side, 8, 2, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(rows, 0))
        + chunk(b"IEND", b"")
    )


def git(root: Path, *args: str) -> None:
    """Runs git in the fixture, failing on any error."""
    _ = subprocess.run(["git", *args], cwd=root, check=True, stdout=subprocess.DEVNULL)


def main() -> None:
    """Writes the project, its PNGs and its first commit, or replaces one PNG."""
    if sys.argv[1] == "--replace":
        side = int(sys.argv[3]) if len(sys.argv) > 3 else DEFAULT_SIDE
        _ = Path(sys.argv[2]).write_bytes(random_png(side))
        return
    root = Path(sys.argv[1])
    count = int(sys.argv[2]) if len(sys.argv) > 2 else 2100
    side = int(sys.argv[3]) if len(sys.argv) > 3 else DEFAULT_SIDE
    root.mkdir(parents=True, exist_ok=False)
    git(root, "init", "--quiet", "--initial-branch=master")
    git(root, "lfs", "install", "--local")
    _ = (root / ".gitattributes").write_text(
        "*.png filter=lfs diff=lfs merge=lfs -text\n"
    )
    _ = (root / ".gitignore").write_text(".godot/\n.tmp/\n")
    _ = (root / "project.godot").write_text(
        'config_version=5\n\n[application]\n\nconfig/name="lfs-fixture"\n'
    )
    textures = root / "textures"
    textures.mkdir()
    for at in range(count):
        _ = (textures / f"t{at:04}.png").write_bytes(random_png(side))
    git(root, "add", "-A")
    git(
        root,
        "-c",
        "user.name=fixture",
        "-c",
        "user.email=fixture@localhost",
        "commit",
        "-qm",
        "fixture",
    )


if __name__ == "__main__":
    main()
