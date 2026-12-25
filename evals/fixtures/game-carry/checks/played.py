#!/usr/bin/env python3
"""Plays the game's scene in the run's result, over two easy levels, and checks what came out.

Usage: played.py carries | replays

- `carries`: each round starts with the score and the balls it should, on the level it should.
- `replays`: the replay the game saved of each round plays to the final state it holds, by the
  repo's own `scripts/replay.sh`.
"""

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

FIXTURE, WORKTREE = (
    Path(os.environ[name]).resolve() for name in ("EVALS_FIXTURE", "EVALS_WORKTREE")
)
sys.path.insert(0, str(FIXTURE.parents[1] / "testbed"))

from suites import SUITES  # noqa: E402

PACK = "packs/main.slatepack"
# The bricks of each level, all on its fifth row, where the ball soon meets every one
LEVELS = {"01-first": ".1..1..1..1.", "02-second": "..1.1..1.1.1"}
FIRST, SECOND = (row.count("1") for row in LEVELS.values())
START_LIVES = 3
ROUNDS = 5


def output(*command: str | Path) -> str:
    """A command's output in the worktree; one that fails ends the check with what it said."""
    done = subprocess.run(command, cwd=WORKTREE, capture_output=True, text=True)
    if done.returncode != 0:
        sys.exit(f"{command[0]} exited {done.returncode}\n{(done.stdout + done.stderr)[-3000:]}")
    return done.stdout


def play(scratch: Path) -> list[dict[str, Any]]:
    """Plays the scene on the easy levels, whose pack it leaves in place, and gives each round."""
    levels = scratch / "levels"
    levels.mkdir()
    for name, row in LEVELS.items():
        level = {
            "title": name,
            "ballSpeed": 420,
            "paddleWidth": 160,
            "rows": ["." * 12] * 4 + [row],
        }
        _ = (levels / f"{name}.json").write_text(json.dumps(level))
    _ = output("bun", "tools/levels/src/main.ts", "pack", levels, "--out", PACK)
    script = FIXTURE / "checks/play_scene.gd"
    said = output(
        *("node_modules/.bin/godot-cli", "engine", "run", "--"),
        *("--fixed-fps", "60", "-s", script, "--", scratch),
    )
    return [json.loads(line) for line in said.splitlines() if line.startswith("{")]


def carries(rounds: list[dict[str, Any]]) -> bool:
    """Whether each round starts from the one before it, and a lost game from nothing."""
    score, lives = 0, START_LIVES
    # Won, won, won on the first level again, lost on the second, then the first from nothing
    for number, bricks in enumerate((FIRST, SECOND, FIRST, SECOND, FIRST), 1):
        played = rounds[number - 1]
        due = {"score": score, "lives": lives, "bricks": bricks}
        if played["started"] != due:
            print(f"round {number} started as {played['started']}, not {due}")
            return False
        is_lost = played["ended"]["phase"] == "LOST"
        score = 0 if is_lost else played["ended"]["score"]
        lives = START_LIVES if is_lost else played["ended"]["lives"]
    return True


def replays(folder: Path) -> bool:
    """Whether each saved replay plays to the state it was saved with."""
    is_right = True
    for number in range(1, ROUNDS + 1):
        file = folder / f"{number}.replay"
        saved = json.loads(file.read_text())["final"]
        played = json.loads(output("scripts/replay.sh", file))["state"]
        if played != saved:
            print(f"replay {number} plays to {played}, but was saved with {saved}")
            is_right = False
    return is_right


def main(arguments: list[str]) -> int:
    """Answers one question about the result; exit 0 is yes."""
    if arguments not in (["carries"], ["replays"]):
        print(__doc__, file=sys.stderr)
        return 2
    SUITES["game"].prepare(WORKTREE)
    pack = (WORKTREE / PACK).read_bytes()
    with tempfile.TemporaryDirectory(prefix="evals-played-") as scratch:
        try:
            rounds = play(Path(scratch))
            if len(rounds) != ROUNDS:
                sys.exit(f"{len(rounds)} rounds were played, not {ROUNDS}")
            is_right = carries(rounds) if arguments == ["carries"] else replays(Path(scratch))
        finally:
            _ = (WORKTREE / PACK).write_bytes(pack)
    return 0 if is_right else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
