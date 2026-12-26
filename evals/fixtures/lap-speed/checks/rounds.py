#!/usr/bin/env python3
"""Plays the game's scene over two easy levels, and checks how fast each round serves.

Usage: rounds.py rounds | replays

- `rounds`: each serves the ball as fast as its lap should, on the level it should.
- `replays`: the replay the game saved of each round plays to the final state it holds.
"""

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(os.environ["EVALS_FIXTURE"]).resolve().parents[1] / "testbed"))

from played import Round, answer

ROWS = {"01-first": ".1..1..1..1.", "02-second": "..1.1..1.1.1"}
FIRST, SECOND = (row.count("1") for row in ROWS.values())
# In pixels a second, and in units a step: 100 units to a pixel, 60 steps to a second
SPEED, SERVED = 300, 500
# The fourth round, on the second level of the second lap, is lost, and tried again
FALLS = [0, 0, 0, 3, 0]
DUE = [(FIRST, 1.0), (SECOND, 1.0), (FIRST, 1.1), (SECOND, 1.1), (SECOND, 1.1)]


def is_right(rounds: list[Round]) -> bool:
    """Whether each round is on its level, and serves at its lap's speed, to a hundredth."""
    for number, (played, (bricks, gain)) in enumerate(zip(rounds, DUE, strict=True), 1):
        found = played["started"]["bricks"], played["served"] / SERVED
        if found[0] != bricks or abs(found[1] - gain) > 0.01:
            print(f"round {number} had {found[0]} bricks and served at {found[1]:.3f} of the speed")
            return False
    return True


if __name__ == "__main__":
    sys.exit(answer(ROWS, SPEED, FALLS, is_right))
