#!/usr/bin/env python3
"""Plays the game's scene over two easy levels, and checks what each round starts with.

Usage: rounds.py rounds | replays

- `rounds`: each starts with the score and the balls it should, on the level it should.
- `replays`: the replay the game saved of each round plays to the final state it holds.
"""

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(os.environ["EVALS_FIXTURE"]).resolve().parents[1] / "testbed"))

from played import Round, answer

ROWS = {"01-first": ".1..1..1..1.", "02-second": "..1.1..1.1.1"}
FIRST, SECOND = (row.count("1") for row in ROWS.values())
START_LIVES = 3
# The first round loses a ball; the fourth, on the second level, loses them all
FALLS = [1, 0, 0, 3, 0]
LEVELS = [FIRST, SECOND, FIRST, SECOND, FIRST]


def is_right(rounds: list[Round]) -> bool:
    """Whether each round starts from the one before it, and a lost game from nothing."""
    score, lives = 0, START_LIVES
    for number, (played, bricks) in enumerate(zip(rounds, LEVELS, strict=True), 1):
        due = {"score": score, "lives": lives, "bricks": bricks}
        if played["started"] != due:
            print(f"round {number} started as {played['started']}, not {due}")
            return False
        is_lost = played["ended"]["phase"] == "LOST"
        score = 0 if is_lost else played["ended"]["score"]
        lives = START_LIVES if is_lost else played["ended"]["lives"]
    return True


if __name__ == "__main__":
    sys.exit(answer(ROWS, 420, FALLS, is_right))
