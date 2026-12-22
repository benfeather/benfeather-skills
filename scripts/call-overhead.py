#!/usr/bin/env python3
"""Times what godot-cli and blender-cli add to a call, beside the bare engine doing the same work.

Runs each call from source and, where a checkout has been built (`bun run build` in the package),
from the bundle projects run. Prints the best wall and CPU milliseconds of each, as a Markdown
table. Give two checkouts to compare them: their runs alternate, so both meet the same load.

  nix develop --command scripts/call-overhead.py [--runs N] [--only TEXT] [CHECKOUT...]
"""

import argparse
import os
import shutil
import subprocess
import tempfile
import time
from pathlib import Path
from typing import NamedTuple

GODOT = "packages/godot-cli"
BLENDER = "packages/blender-cli"
PROJECT = {
    "project.godot": 'config_version=5\n[application]\nconfig/name="overhead"\n'
    'run/main_scene="res://main.tscn"\n',
    "main.tscn": '[gd_scene format=3]\n\n[node name="Main" type="Node3D"]\n\n'
    '[node name="Cam" type="Camera3D" parent="."]\n',
    "a.gd": "extends Node\n\n\nfunc _ready() -> void:\n\tpass\n",
    "quit.gd": "extends SceneTree\n\n\nfunc _init() -> void:\n\tquit()\n",
    "noop.py": "print(1)\n",
    ".gitignore": ".godot/\n.tmp/\n",
}


class Case(NamedTuple):
    """One call: a tool's package and its arguments, or a bare engine's command."""

    name: str
    package: str | None
    args: list[str]


class Cost(NamedTuple):
    """What one run took, in milliseconds, and how it exited."""

    wall: float
    cpu: float
    code: int


def program(name: str) -> str:
    found = shutil.which(name)
    if found is None:
        raise SystemExit(
            f"call-overhead: {name} is not on PATH; run inside `nix develop`."
        )
    return found


def cases(project: Path) -> list[Case]:
    godot, blender = program("godot"), program("blender")
    headless = [godot, "--headless", "--path", str(project)]
    engine_run = ["engine", "run", "--", "--headless", "-s", "quit.gd"]
    shot = [
        "scene",
        "shot",
        "main.tscn",
        "--render",
        "gpu",
        "--allow-errors",
        "--out",
        ".tmp/shot",
    ]
    return [
        Case("bun, empty script", None, [program("bun"), "-e", "0"]),
        Case("godot-cli help", GODOT, ["help"]),
        Case("godot-cli scene shot --help", GODOT, ["scene", "shot", "--help"]),
        Case("godot-cli scene nope", GODOT, ["scene", "nope"]),
        Case("godot-cli job list", GODOT, ["job", "list"]),
        Case("godot-cli doctor", GODOT, ["doctor"]),
        Case("godot-cli format a.gd", GODOT, ["format", "a.gd"]),
        Case("bare godot -s quit.gd", None, [*headless, "-s", "quit.gd"]),
        Case("godot-cli engine run -s quit.gd", GODOT, engine_run),
        Case("bare godot --import (warm)", None, [*headless, "--import"]),
        Case("godot-cli import (warm)", GODOT, ["import"]),
        Case("godot-cli scene shot, gpu", GODOT, shot),
        Case("blender-cli --help", BLENDER, ["--help"]),
        Case("blender-cli sheet --help", BLENDER, ["sheet", "--help"]),
        Case("blender-cli run --nope", BLENDER, ["run", "--nope"]),
        Case("blender-cli job status", BLENDER, ["job", "status"]),
        Case("blender-cli doctor", BLENDER, ["doctor"]),
        Case(
            "bare blender -b noop.py",
            None,
            [blender, "-b", "--factory-startup", "-P", "noop.py"],
        ),
        Case("blender-cli run noop.py", BLENDER, ["run", "noop.py"]),
    ]


def make_project(folder: Path) -> None:
    for name, text in PROJECT.items():
        _ = (folder / name).write_text(text)
    identity = ["-c", "user.name=x", "-c", "user.email=x@example.invalid"]
    for args in (
        ["init", "-q"],
        ["add", "-A"],
        [*identity, "commit", "-qm", "x", "--no-verify"],
    ):
        _ = subprocess.run(["git", *args], cwd=folder, check=True)


def measure(command: list[str], cwd: Path) -> Cost:
    start = time.perf_counter()
    child = subprocess.Popen(
        command,
        cwd=cwd,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    _, status, usage = os.wait4(child.pid, 0)
    wall = time.perf_counter() - start
    child.returncode = os.waitstatus_to_exitcode(status)
    return Cost(wall * 1000, (usage.ru_utime + usage.ru_stime) * 1000, child.returncode)


def variants(checkouts: list[Path]) -> list[tuple[str, Path, str]]:
    """Each column: its heading, its checkout, and the CLI's file inside a package."""
    found: list[tuple[str, Path, str]] = []
    for checkout in checkouts:
        for kind, file in (("source", "src/cli.ts"), ("bundle", "dist/cli.js")):
            if all(
                (checkout / package / file).exists() for package in (GODOT, BLENDER)
            ):
                found.append((f"{checkout.name} {kind}", checkout, file))
    if not found:
        raise SystemExit("call-overhead: no checkout given holds the tools' packages.")
    return found


def cell(costs: list[Cost]) -> str:
    best = min(costs)
    failed = f" (exit {best.code})" if best.code else ""
    return f"{best.wall:.0f} / {min(cost.cpu for cost in costs):.0f}{failed}"


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    _ = parser.add_argument(
        "--runs", type=int, default=3, help="runs of each call (default 3)"
    )
    _ = parser.add_argument(
        "--only", default="", help="only the calls whose name holds TEXT"
    )
    _ = parser.add_argument(
        "checkouts", nargs="*", type=Path, help="default: this checkout"
    )
    options = parser.parse_args()
    here = Path(__file__).resolve().parent.parent
    columns = variants([path.resolve() for path in options.checkouts] or [here])
    bun = program("bun")
    print(
        "| Call (wall / CPU ms) | " + " | ".join(name for name, _, _ in columns) + " |"
    )
    print("| --- |" + " --- |" * len(columns))
    with tempfile.TemporaryDirectory(prefix="call-overhead.") as folder:
        project = Path(folder).resolve()
        make_project(project)
        # An engine run refuses a project that was never imported.
        _ = measure(
            [program("godot"), "--headless", "--path", folder, "--import"], project
        )
        for case in cases(project):
            if options.only not in case.name:
                continue
            if case.package is None:
                bare = cell([measure(case.args, project) for _ in range(options.runs)])
                print(
                    f"| {case.name} | {bare} |" + " |" * (len(columns) - 1), flush=True
                )
                continue
            costs: list[list[Cost]] = [[] for _ in columns]
            for _ in range(options.runs):
                for column, (_, checkout, file) in zip(costs, columns, strict=True):
                    cli = [bun, str(checkout / case.package / file)]
                    column.append(measure([*cli, *case.args], project))
            print(f"| {case.name} | " + " | ".join(map(cell, costs)) + " |", flush=True)


if __name__ == "__main__":
    main()
