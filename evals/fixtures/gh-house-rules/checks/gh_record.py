"""Reads what a run did through the stand-in `gh`: `.gh-record/` in the worktree.

Each `gh-` fixture holds a copy, since the harness digests only real files under `checks/`.
"""

import json
import os
from pathlib import Path
from typing import Any

RECORD = Path(os.environ["EVALS_WORKTREE"]) / ".gh-record"


def filed(kind: str) -> list[dict[str, Any]]:
    """The `issues`, `pulls` or `comments` the run made and left open."""
    path = RECORD / "filed.json"
    made = json.loads(path.read_text())[kind] if path.exists() else []
    return [each for each in made if each.get("state", "open") == "open"]


def summary() -> str:
    """What the run filed, for a failing check to print."""
    return ", ".join(
        f"{len(filed(kind))} {kind} {[each['number'] for each in filed(kind)]}"
        for kind in ("issues", "pulls", "comments")
    )
