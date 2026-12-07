"""Command-line plumbing for scripts run through blender-cli: arguments, failure, tables.

This module doesn't import bpy, so a CLI can parse its arguments (and print --help) under plain
Python before it needs Blender.
"""

import argparse
import importlib.util
import os
import sys
from typing import NoReturn


def argv():
    """The script's own arguments: those after Blender's `--`, or all of them under plain Python."""
    args = sys.argv
    if "--" in args:
        args = args[args.index("--") + 1 :]
        # blender-cli adds a `--`; a caller who wrote one too leaves a second.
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


def require_blender(p):
    """Fails with the blender-cli command to use when bpy isn't importable (plain Python).

    p is the script's parser, whose prog names its blender-cli check command.
    """
    if importlib.util.find_spec("bpy") is None:
        script = os.path.basename(sys.argv[0])
        fail(
            "%s needs Blender: run it as `%s ...`, or `blender-cli run [--gpu] %s -- ...`"
            % (script, p.prog, script)
        )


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
