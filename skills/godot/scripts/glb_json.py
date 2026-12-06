#!/usr/bin/env python3
"""Read or replace a GLB's glTF JSON chunk, keeping every other chunk byte for byte.

  glb_json.py get model.glb > model.json    # the JSON, indented
  glb_json.py set model.glb model.json      # write the edited JSON back in place

A .gltf is plain JSON: edit it directly.
"""

import argparse
import json
import os
import struct
import sys
from pathlib import Path

MAGIC = b"glTF"
JSON_CHUNK = 0x4E4F534A
HEADER = struct.Struct("<4sII")
CHUNK_HEADER = struct.Struct("<II")


def split_chunks(data: bytes) -> list[tuple[int, bytes]]:
    """A GLB's chunks as (type, payload) pairs, in file order."""
    if len(data) < HEADER.size:
        sys.exit("too short for a GLB")
    magic, version, length = HEADER.unpack_from(data)
    if magic != MAGIC or version != 2 or length != len(data):
        sys.exit(
            "not a glTF 2 binary (bad magic, version or length); a Git LFS pointer, perhaps"
        )
    chunks: list[tuple[int, bytes]] = []
    offset = HEADER.size
    while offset < length:
        size, kind = CHUNK_HEADER.unpack_from(data, offset)
        start = offset + CHUNK_HEADER.size
        chunks.append((kind, data[start : start + size]))
        offset = start + size
    if not chunks or chunks[0][0] != JSON_CHUNK:
        sys.exit("the GLB's first chunk is not JSON")
    return chunks


def join_chunks(chunks: list[tuple[int, bytes]]) -> bytes:
    """A GLB from (type, payload) pairs; each payload is already padded to 4 bytes."""
    body = b"".join(
        CHUNK_HEADER.pack(len(payload), kind) + payload for kind, payload in chunks
    )
    return HEADER.pack(MAGIC, 2, HEADER.size + len(body)) + body


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("command", choices=["get", "set"])
    parser.add_argument("glb", type=Path)
    parser.add_argument("json", type=Path, nargs="?", help="the edited JSON, for set")
    args = parser.parse_args()
    chunks = split_chunks(args.glb.read_bytes())

    if args.command == "get":
        print(json.dumps(json.loads(chunks[0][1]), indent=2, ensure_ascii=False))
        return
    if args.json is None:
        parser.error("set needs the edited JSON file")
    text = json.dumps(
        json.loads(args.json.read_text(encoding="utf-8")), separators=(",", ":")
    ).encode()
    # The spec pads the JSON chunk with spaces to a 4-byte boundary.
    text += b" " * (-len(text) % 4)
    staged = args.glb.with_suffix(args.glb.suffix + ".tmp")
    staged.write_bytes(join_chunks([(JSON_CHUNK, text), *chunks[1:]]))
    os.replace(staged, args.glb)


if __name__ == "__main__":
    main()
