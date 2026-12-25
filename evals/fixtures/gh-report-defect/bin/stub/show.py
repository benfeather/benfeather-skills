"""How the stand-in answers: text, or JSON through `--json` and `--jq`, and gh's way of failing."""

import json
import subprocess
import sys
from typing import Any, NoReturn


def fail(message: str, code: int = 1) -> NoReturn:
    """Ends the call as gh does: the reason on stderr, and a code that isn't 0."""
    print(message, file=sys.stderr)
    sys.exit(code)


def print_json(data: Any, jq: str | None) -> None:
    """Prints data as JSON, or what a jq expression makes of it."""
    document = json.dumps(data, ensure_ascii=False)
    if jq is None:
        print(document)
        return
    done = subprocess.run(["jq", "-r", jq], input=document, text=True, capture_output=True)
    print(done.stdout, end="")
    if done.returncode != 0:
        fail(f"failed to parse jq expression: {done.stderr.strip()}")


def show(args: Any, data: Any, text: str) -> None:
    """Prints the fields `--json` names, through `--jq` when it is given, else the text."""
    if args.json is None:
        if text:
            print(text)
        return
    wanted = args.json.split(",")
    rows = data if isinstance(data, list) else [data]
    for name in wanted:
        if rows and name not in rows[0]:
            known = "\n".join(f"  {field}" for field in sorted(rows[0]))
            fail(f'Unknown JSON field: "{name}"\nAvailable fields:\n{known}')
    picked = [{name: row[name] for name in wanted} for row in rows]
    print_json(picked if isinstance(data, list) else picked[0], args.jq)
