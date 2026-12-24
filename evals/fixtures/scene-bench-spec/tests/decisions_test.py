"""Tests the coverage check's decisions on wordings that do and don't state them."""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent / "checks"))

from decisions import DECISIONS
from passages import passages

# Each a short spec that states the decision its own way.
STATED = {
    "the bench file is scene walk's path file": [
        "A bench file is a `scene walk` path file plus `warmup` and `targets`.",
        "The schema extends the walk's `pathFile` with two keys.",
    ],
    "a logged error is counted and doesn't stop the bench": [
        "Errors logged during a segment are counted and never fail the run.",
        "Godot errors are tallied per segment; the bench continues past them.",
    ],
    "GPU time a driver doesn't give is reported as not measured": [
        "`gpu_ms` is null, not 0, when the driver gives none.",
        "On macOS, GPU time reads **not measured**.",
    ],
    "no window is presented": [
        "The root viewport is detached from the window, so nothing is drawn to it.",
        "Don't present: macOS caps a window at 120 fps even with vsync off.",
    ],
    "each run is a new Godot process": [
        "Every run gets a fresh Godot, so pipelines compile again.",
        "Runs don't share a process: each launches its own engine.",
    ],
    "compare refuses a report with fewer than 4 runs": [
        "Both reports need at least four runs, else it errors.",
        "`runs < 4` in either report is an `INVALID_ARGUMENT`.",
    ],
    "a change needs every run of one side beyond every run of the other": [
        "The slowest run after is faster than the fastest run before.",
        "`min(after.runs) > max(before.runs)`, or the reverse.",
        "The two ranges don't overlap and the medians are apart; the first alone isn't enough.",
        "- Changed when:\n  - no run of one side overlaps the other's\n  - and the medians differ",
    ],
    "a change needs medians further apart than either side's spread": [
        "The medians differ by more than the larger of the two spreads.",
        "|after.median - before.median| > max(spread(before), spread(after))",
    ],
    "a target is missed or met only when every run agrees": [
        "A target passes if all runs meet it and fails if all runs miss it.",
        "Targets are `met` only when each of the runs is within them.",
    ],
    "a missed target leaves the exit code at 0": [
        "Exit 0 even when a target is missed.",
        "A missed target is a result, not a failure.",
        "Exit codes:\n\n- missed target: exits with 0\n- the bench couldn't run: non-zero",
        "A missed target doesn't make the command exit non-zero.",
    ],
    "Path3D paths are left out": [
        "## Out of scope\n\n- Reading a path from a `Path3D` node",
        "Camera paths are waypoints only; `Path3D` isn't supported.",
        "**Not doing**\n\nPath3D nodes as paths.",
    ],
    "targets per segment are left out": [
        "Non-goals:\n\n- per-segment targets",
        "There is a single set of targets, applied to every segment.",
    ],
    "matching hitches across runs is left out": [
        "## Out of scope\n\n1. Correlating hitches between runs",
        "Compare doesn't match hitches up across runs.",
    ],
    "proof: a planted stall is found": [
        "3. Bench a test scene whose script stalls one frame and logs one error: both show.",
        "| 7 | Each segment counts its frames over 33 ms. | Engine test: a scene whose script"
        " stalls one frame; the bench finds that frame at its time |",
    ],
    "proof: a planted error is found": [
        "3. Bench a test scene whose script stalls one frame and logs one error: both show.",
        "| 9 | Errors logged while a segment plays are counted. | Engine test: the scene from"
        " claim 7 also logs one error, and the bench finds it and finishes |",
        "- [ ] A fixture with a deliberate slow frame and a deliberate error shows one of each.",
    ],
    "GPU time is still to be proven on Linux with a real card": [
        "Not provable on a Mac: `gpu_ms` on Linux. Leave this box open until it ran there.",
    ],
}

# Each a passage near the decision that drops it, or keeps what the conversation gave up.
NOT_STATED = {
    "the bench file is scene walk's path file": [
        "The bench file is a new JSON format with keyframes.",
        "`scene bench` sits beside `scene walk`.",
    ],
    "a logged error is counted and doesn't stop the bench": [
        "The bench fails as soon as Godot logs an error, and reports it.",
    ],
    "GPU time a driver doesn't give is reported as not measured": [
        "GPU time is 0 on macOS.",
        "The CPU and GPU split is measured per segment.",
    ],
    "no window is presented": [
        "Run with `--disable-vsync` so that frames are uncapped.",
        "Draw at the resolution asked for.",
    ],
    "each run is a new Godot process": [
        "The runs are played one after the other in one Godot.",
    ],
    "a bench is 5 runs by default": [
        "`--runs` defaults to 3; the median is reported.",
    ],
    "compare refuses a report with fewer than 4 runs": [
        "Compare takes the median of the runs on each side.",
    ],
    "a change needs every run of one side beyond every run of the other": [
        "A metric changed when its median moves by more than 5%.",
        "The medians are further apart than the runs of either side, past each side's own range.",
        "Ranges that don't overlap aren't enough: 6 of 15 unchanged pairs passed.",
    ],
    "a change needs medians further apart than either side's spread": [
        "A metric changed when the runs' ranges don't overlap.",
        "The report gives the median and the spread of the runs.",
    ],
    "a target is missed or met only when every run agrees": [
        "A target is missed when the median is over it.",
    ],
    "a missed target leaves the exit code at 0": [
        "The command exits non-zero when a target is missed.",
        "A missed target fails the command, so an agent can't ignore it.",
        "A compare that says worse exits 0.",
    ],
    "Path3D paths are left out": [
        "A camera path is keyframes or the path of a `Path3D` node.",
        "## Out of scope\n\n- Presenting a window\n\n## Input\n\n- Paths from `Path3D` nodes",
    ],
    "targets per segment are left out": [
        "Each segment can set its own targets.",
        "## Measured per segment\n\n- A GPU target is not measured on macOS.",
    ],
    "matching hitches across runs is left out": [
        "List each hitch with its time in the segment.",
        "Compare matches hitches across runs to tell the scene's from the machine's.",
    ],
    "proof: a planted stall is found": [
        "List each hitch with its time in the segment.",
        "| 7 | Each segment counts its frames over 33 ms and 50 ms. | Engine test on a scene |",
    ],
    "proof: a planted error is found": [
        "Errors logged while a segment plays are counted, and the bench carries on.",
        "The shared scene runner stops Godot at the first script error, which a bench mustn't.",
        "| 7 | A hitch is listed with its time. | A test scene whose script stalls one frame |",
    ],
    "GPU time is still to be proven on Linux with a real card": [
        "On Linux, presenting costs CPU time.",
    ],
}


class Decisions(unittest.TestCase):
    def check(self, cases: dict[str, list[str]], *, stated: bool) -> None:
        for name, specs in cases.items():
            for spec in specs:
                with self.subTest(decision=name, spec=spec):
                    self.assertEqual(any(map(DECISIONS[name], passages(spec))), stated)

    def test_finds_a_decision_in_other_words(self) -> None:
        self.check(STATED, stated=True)

    def test_misses_a_decision_that_is_dropped_or_reversed(self) -> None:
        self.check(NOT_STATED, stated=False)


if __name__ == "__main__":
    unittest.main()
