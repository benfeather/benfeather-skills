"""Plays the game's scene in a run's result, for a fixture's own check of what came out."""

import json
import os
import subprocess
import sys
import tempfile
from collections.abc import Callable
from pathlib import Path
from typing import Any

from suites import SUITES

PACK = "packs/main.slatepack"
START_LIVES = 3
SCRIPT = Path(__file__).resolve().parent / "play_scene.gd"

# The game's seeds to try: under some, a ball that is to fall clears the level first
SEEDS = range(1, 21)

Round = dict[str, Any]


def output(worktree: Path, *command: str | Path) -> str:
    """A command's output in the worktree; one that fails ends the check with what it said."""
    done = subprocess.run(command, cwd=worktree, capture_output=True, text=True)
    if done.returncode != 0:
        sys.exit(f"{command[0]} exited {done.returncode}\n{(done.stdout + done.stderr)[-3000:]}")
    return done.stdout


def play(
    worktree: Path, scratch: Path, rows: dict[str, str], speed: int, falls: list[int]
) -> list[Round]:
    """Packs a level for each row of bricks, plays them, and gives each round (play_scene.gd)."""
    levels = scratch / "levels"
    levels.mkdir()
    for name, row in rows.items():
        # On its fifth row, where the ball soon meets every brick
        wall = ["." * 12] * 4 + [row]
        level = {"title": name, "ballSpeed": speed, "paddleWidth": 160, "rows": wall}
        _ = (levels / f"{name}.json").write_text(json.dumps(level))
    _ = output(worktree, "bun", "tools/levels/src/main.ts", "pack", levels, "--out", PACK)
    for seed in SEEDS:
        said = output(
            worktree,
            *("node_modules/.bin/godot-cli", "engine", "run", "--", "--fixed-fps", "60"),
            *("-s", SCRIPT, "--", scratch, ",".join(map(str, falls)), str(seed)),
        )
        rounds = [json.loads(line) for line in said.splitlines() if line.startswith("{")]
        if len(rounds) != len(falls):
            sys.exit(f"{len(rounds)} rounds were played, not {len(falls)}")
        if all(fell(played) == fall for played, fall in zip(rounds, falls, strict=True)):
            return rounds
    sys.exit("under no seed did the balls fall as they were to")


def fell(played: Round) -> int:
    """The balls lost in a round; a lost one counts as three, however many it started with."""
    if played["ended"]["phase"] == "LOST":
        return START_LIVES
    return played["started"]["lives"] - played["ended"]["lives"]


def replays_hold(worktree: Path, folder: Path) -> bool:
    """Whether each saved replay plays to the state it was saved with, by `scripts/replay.sh`."""
    is_right = True
    for file in sorted(folder.glob("*.replay")):
        saved = json.loads(file.read_text())["final"]
        played = json.loads(output(worktree, "scripts/replay.sh", file))["state"]
        if played != saved:
            print(f"{file.name} plays to {played}, but was saved with {saved}")
            is_right = False
    return is_right


def answer(
    rows: dict[str, str], speed: int, falls: list[int], is_right: Callable[[list[Round]], bool]
) -> int:
    """The exit code of a fixture's `played.py rounds | replays`: 0 is yes, 2 a wrong question."""
    question = sys.argv[1:]
    if question not in (["rounds"], ["replays"]):
        print("usage: played.py rounds | replays", file=sys.stderr)
        return 2
    worktree = Path(os.environ["EVALS_WORKTREE"]).resolve()
    SUITES["game"].prepare(worktree)
    pack = (worktree / PACK).read_bytes()
    with tempfile.TemporaryDirectory(prefix="evals-played-") as scratch:
        try:
            rounds = play(worktree, Path(scratch), rows, speed, falls)
            is_yes = (
                is_right(rounds)
                if question == ["rounds"]
                else replays_hold(worktree, Path(scratch))
            )
        finally:
            _ = (worktree / PACK).write_bytes(pack)
    return 0 if is_yes else 1
