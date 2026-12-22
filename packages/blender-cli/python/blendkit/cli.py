"""Command-line plumbing for scripts run through blender-cli: arguments, failure, tables.

blender-cli declares each check's options, answers its --help and refuses its mistakes before
Blender starts (its src/checks/), so a script here reads arguments that are already right.
"""

import importlib.util
import json
import os
import sys
import types
from typing import NoReturn


def arguments(check):
    """The check's arguments, which blender-cli parsed: the JSON object after Blender's `--`.

    Fails with the blender-cli command to use when started any other way, as under plain Python.
    """
    given = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    if len(given) != 1 or importlib.util.find_spec("bpy") is None:
        fail(
            "%s is blender-cli's: run it as `blender-cli %s ...`, or your own script as `blender-cli run`"
            % (os.path.basename(sys.argv[0]), check)
        )
    return types.SimpleNamespace(**json.loads(given[0]))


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
