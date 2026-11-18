"""Command-line plumbing for scripts run through blender-dev: arguments, failure, tables.

This module doesn't import bpy, so a CLI can parse its arguments (and print --help) under plain
Python before it needs Blender.
"""

import argparse
import os
import shutil
import subprocess
import sys
from typing import NoReturn

# The scripts blender-dev runs as its own subcommands, which know whether they draw on the GPU.
CHECKS = {
    "audit.py": "audit",
    "export_check.py": "export-check",
    "inspect_scene.py": "inspect",
    "selftest.py": "selftest",
    "sheet.py": "sheet",
}


def argv():
    """The script's own arguments: those after Blender's `--`, or all of them under plain Python."""
    args = sys.argv
    if "--" in args:
        args = args[args.index("--") + 1 :]
        # blender-dev adds a `--`; a caller who wrote one too leaves a second.
        return args[1:] if args[:1] == ["--"] else args
    return args[1:]


def parser(prog, description, epilog=None):
    """An ArgumentParser whose help keeps the description's and epilog's line breaks."""
    return argparse.ArgumentParser(
        prog=prog,
        description=description,
        epilog=epilog,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )


def parse(p):
    """Parses argv() with p."""
    return p.parse_args(argv())


def need_blender(script):
    """Re-runs script through `blender-dev run` when bpy isn't importable (plain Python), else returns.

    Lets an agent run `python3 audit.py file.glb` and still get Blender, under blender-dev's slot,
    memory limit and GPU lease.
    """
    try:
        import bpy  # noqa: F401
    except ImportError:
        if shutil.which("blender-dev") is None:
            fail("blender-dev is not on PATH: run this script with `blender-dev run`")
        check = CHECKS.get(os.path.basename(script))
        if check is None:
            command = ["blender-dev", "run", os.path.abspath(script), "--", *argv()]
        else:
            command = ["blender-dev", check, *argv()]
        sys.exit(subprocess.run(command, check=False).returncode)


def fail(msg, code=1) -> NoReturn:
    """Prints msg to stderr as an error and exits with code."""
    print("error: %s" % msg, file=sys.stderr, flush=True)
    sys.exit(code)


def table(rows, headers):
    """Formats rows (sequences of values) as a plain-text table with headers, columns padded."""
    cells = [[str(h) for h in headers]] + [[str(c) for c in row] for row in rows]
    widths = [max(len(r[i]) for r in cells) for i in range(len(headers))]
    lines = [
        "  ".join(c.ljust(w) for c, w in zip(r, widths, strict=True)).rstrip()
        for r in cells
    ]
    lines.insert(1, "  ".join("-" * w for w in widths))
    return "\n".join(lines)
