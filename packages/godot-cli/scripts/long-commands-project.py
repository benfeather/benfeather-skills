#!/usr/bin/env python3
"""Write a generated Godot project of realistic size, for timing godot-cli's long commands.

usage: long-commands-project.py FOLDER GUT_ADDON

FOLDER is made (it must not exist) and holds a committed git checkout: scripts, scenes, textures,
models, documents, a GUT suite, a few scenarios, capture files and an export preset. GUT_ADDON is an
addons/gut folder to copy in. The same call always writes the same project.

Before timing, run `godot-cli format` and `godot-cli import` in it and commit, so that verify passes.
"""

import json
import random
import shutil
import struct
import subprocess
import sys
import zlib
from pathlib import Path

SCRIPTS, TEXTURES, MODELS, LEVELS, TESTS, DOCS = 600, 400, 80, 300, 40, 100
RUNNER = "tests/scenarios/drive.gd"


def png(size: int, rng: random.Random) -> bytes:
    """A size-pixel square of soft noise, which compresses about as well as a painted texture."""
    rows = bytearray()
    tint = [rng.randrange(40, 200) for _ in range(3)]
    for _ in range(size):
        rows.append(0)
        noise = rng.randbytes(size)
        for value in noise:
            rows.extend((tint[0] + (value & 15), tint[1] + (value >> 4), tint[2]))

    def chunk(kind: bytes, data: bytes) -> bytes:
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

    head = struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", head)
        + chunk(b"IDAT", zlib.compress(bytes(rows), 3))
        + chunk(b"IEND", b"")
    )


def glb(side: int, rng: random.Random) -> bytes:
    """A model of one bumpy grid, side by side quads."""
    points = [
        (x / side - 0.5, rng.random() * 0.2, z / side - 0.5)
        for z in range(side + 1)
        for x in range(side + 1)
    ]
    faces: list[int] = []
    for z in range(side):
        for x in range(side):
            a = z * (side + 1) + x
            faces += [a, a + side + 1, a + 1, a + 1, a + side + 1, a + side + 2]
    positions = b"".join(struct.pack("<3f", *p) for p in points)
    normals = struct.pack("<3f", 0, 1, 0) * len(points)
    indices = struct.pack(f"<{len(faces)}I", *faces)
    views, offset = [], 0
    for data in (positions, normals, indices):
        views.append({"buffer": 0, "byteOffset": offset, "byteLength": len(data)})
        offset += len(data)
    low = [min(p[i] for p in points) for i in range(3)]
    high = [max(p[i] for p in points) for i in range(3)]
    count = len(points)
    document = {
        "asset": {"version": "2.0"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0, "name": "Body"}],
        "meshes": [
            {"primitives": [{"attributes": {"POSITION": 0, "NORMAL": 1}, "indices": 2}]}
        ],
        "buffers": [{"byteLength": offset}],
        "bufferViews": views,
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": count, "type": "VEC3"}
            | {"min": low, "max": high},
            {"bufferView": 1, "componentType": 5126, "count": count, "type": "VEC3"},
            {
                "bufferView": 2,
                "componentType": 5125,
                "count": len(faces),
                "type": "SCALAR",
            },
        ],
    }
    text = json.dumps(document).encode()
    text += b" " * (-len(text) % 4)
    blob = positions + normals + indices
    return (
        struct.pack("<4sII", b"glTF", 2, 28 + len(text) + len(blob))
        + struct.pack("<I4s", len(text), b"JSON")
        + text
        + struct.pack("<I4s", len(blob), b"BIN\0")
        + blob
    )


def script(index: int) -> str:
    """A class of a few dozen lines, which uses the class before it."""
    lines = [f"class_name Part{index}", "extends Node3D", ""]
    if index:
        lines += [f"var before: Part{index - 1}", ""]
    lines.append("")
    for number in range(12):
        lines += [
            f"## Step {number}.",
            f"func step_{number}(value: float) -> float:",
            "\tvar total := 0.0",
            "\tfor turn in 4:",
            f"\t\ttotal += sin(value * {number + 1}.0 + turn)",
            "\treturn total",
            "",
            "",
        ]
    return "\n".join(lines).rstrip() + "\n"


def level(index: int) -> str:
    """A scene of lit, textured boxes and two models, one of them turning."""
    text = [
        "[gd_scene format=3]\n",
        '[ext_resource type="Script" path="res://game/spin.gd" id="1"]',
        f'[ext_resource type="Texture2D" path="res://assets/textures/t{index % TEXTURES}.png" id="2"]',
        f'[ext_resource type="PackedScene" path="res://assets/models/m{index % MODELS}.glb" id="3"]\n',
        '[sub_resource type="StandardMaterial3D" id="mat"]\nalbedo_texture = ExtResource("2")\n',
        '[sub_resource type="BoxMesh" id="box"]\nmaterial = SubResource("mat")\n',
        '[node name="Level" type="Node3D"]\n',
        '[node name="Sun" type="DirectionalLight3D" parent="."]',
        "transform = Transform3D(1, 0, 0, 0, 0.5, 0.866, 0, -0.866, 0.5, 0, 8, 0)",
        "shadow_enabled = true\n",
        '[node name="Eye" type="Camera3D" parent="."]',
        "transform = Transform3D(1, 0, 0, 0, 0.9, 0.436, 0, -0.436, 0.9, 0, 5, 10)\n",
        '[node name="Model" parent="." instance=ExtResource("3")]',
        "transform = Transform3D(4, 0, 0, 0, 4, 0, 0, 0, 4, 0, 0.5, 0)",
        'script = ExtResource("1")\n',
    ]
    for box in range(24):
        text += [
            f'[node name="Box{box}" type="MeshInstance3D" parent="."]',
            f"transform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, {box % 6 * 2 - 5}, 0, {box // 6 * 2 - 4})",
            'mesh = SubResource("box")\n',
        ]
    return "\n".join(text)


def gut_test(index: int) -> str:
    """A test file of ten quick tests, one of which waits a few frames."""
    lines = ["extends GutTest", "", ""]
    for number in range(9):
        lines += [
            f"func test_step_{number}() -> void:",
            f"\tvar part := Part{index * 7}.new()",
            f"\tassert_almost_eq(part.step_{number}(0.5), part.step_{number}(0.5), 0.001)",
            "\tpart.free()",
            "",
            "",
        ]
    lines += [
        "func test_waits() -> void:",
        "\tawait wait_physics_frames(5)",
        "\tassert_true(true)",
    ]
    return "\n".join(lines) + "\n"


PROJECT = """config_version=5

[application]

config/name="Long commands"
run/main_scene="res://levels/l0.tscn"
config/features=PackedStringArray("4.7", "Forward Plus")

[physics]

common/max_physics_steps_per_frame=8
"""

SPIN = """extends Node3D


func _process(delta: float) -> void:
\trotate_y(delta)
"""

DRIVE = """extends SceneTree


func _initialize() -> void:
\tvar level: Node = (load("res://levels/l0.tscn") as PackedScene).instantiate()
\troot.add_child(level)
\tprint("Hosting")
\tfor frame in 120:
\t\tawait process_frame
\tprint("Scenario: 1 checks, 0 failures")
\tquit()
"""

PRESET = """[preset.0]

name="Linux"
platform="Linux"
runnable=true
export_filter="all_resources"
include_filter=""
exclude_filter="addons/*, tests/*"
export_path="build/game.x86_64"

[preset.0.options]

custom_template/debug="{template}"
custom_template/release="{template}"
binary_format/embed_pck=false
texture_format/s3tc_bptc=true
binary_format/architecture="x86_64"
"""


def texts(root: Path) -> dict[str, str]:
    """Every text file of the project, by its path."""
    recipe = {"script": RUNNER, "args": [], "alone": True, "covers": ["levels"]}
    eyes = [
        {"name": f"view{n}", "at": [n - 4, 3, 9], "look": [0, 0, 0]} for n in range(8)
    ]
    walk = [
        {"name": "along", "speed": 3, "keys": [{"at": [-6, 2, 8]}, {"at": [6, 2, 8]}]},
        {"name": "round", "speed": 3, "keys": [{"at": [0, 4, 9], "spin": 4}]},
    ]
    profile = {
        "scenarios": {
            "manifest": "tests/scenarios/recipes.json",
            "runner": RUNNER,
            "pacing": {},
        },
        "policies": {"assets": False},
    }
    files = {
        "project.godot": PROJECT,
        "godot-cli.json": json.dumps(profile, indent=2) + "\n",
        ".gitignore": ".godot/\n.tmp/\nbuild/\n",
        "export_presets.cfg": PRESET.format(template=root.resolve() / ".git/template"),
        "game/spin.gd": SPIN,
        RUNNER: DRIVE,
        "tests/scenarios/recipes.json": json.dumps(
            {f"{name}_level": recipe for name in ("day", "dusk", "night")}, indent=2
        )
        + "\n",
        "captures/views.json": json.dumps({"scene": "levels/l0.tscn", "views": eyes})
        + "\n",
        "captures/walk.json": json.dumps({"scene": "levels/l0.tscn", "segments": walk})
        + "\n",
    }
    files |= {f"game/parts/p{n // 50}/part_{n}.gd": script(n) for n in range(SCRIPTS)}
    files |= {f"levels/l{n}.tscn": level(n) for n in range(LEVELS)}
    files |= {f"tests/unit/part_{n}_test.gd": gut_test(n) for n in range(TESTS)}
    files |= {
        f"docs/d{n}.md": f"# Note {n}\n\nSee [the next](d{(n + 1) % DOCS}.md).\n" * 5
        for n in range(DOCS)
    }
    return files


def template() -> bytes:
    """A stand-in export template: an x86_64 ELF header, which the export checks, then padding."""
    fields = (2, 62, 1, 0, 64, 0, 0, 64, 56, 0, 64, 0, 0)
    header = b"\x7fELF\x02\x01\x01" + bytes(9) + struct.pack("<HHIQQQIHHHHHH", *fields)
    return header + bytes(60_000_000)


def main() -> None:
    root, gut = Path(sys.argv[1]), Path(sys.argv[2])
    root.mkdir(parents=True)
    rng = random.Random(199)
    subprocess.run(
        ["git", "init", "--quiet", "--initial-branch=master", root], check=True
    )
    (root / ".git/template").write_bytes(template())
    for path, text in texts(root).items():
        (root / path).parent.mkdir(parents=True, exist_ok=True)
        (root / path).write_text(text)
    for folder in ("textures", "models"):
        (root / "assets" / folder).mkdir(parents=True)
    for n in range(TEXTURES):
        size = 1024 if n % 20 == 0 else 512 if n % 4 == 0 else 256
        (root / f"assets/textures/t{n}.png").write_bytes(png(size, rng))
    for n in range(MODELS):
        (root / f"assets/models/m{n}.glb").write_bytes(glb(40, rng))
    shutil.copytree(gut, root / "addons/gut")
    who = ["-c", "user.name=Generated", "-c", "user.email=generated@example.invalid"]
    subprocess.run(["git", "-C", root, "add", "--all"], check=True)
    subprocess.run(
        [
            "git",
            "-C",
            root,
            *who,
            "commit",
            "--quiet",
            "--message",
            "Generated project",
        ],
        check=True,
    )


if __name__ == "__main__":
    main()
