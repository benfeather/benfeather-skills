#!/usr/bin/env python3
"""Tests result.py; one fixture links this file into its `tests/`, so the gate runs it."""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from result import slower
from suites import Spent


class Slower(unittest.TestCase):
    def stretch(self, now: Spent, reference: Spent, wall: float, cpu: float) -> None:
        by = slower(now, reference)
        self.assertAlmostEqual(by.wall, wall)
        self.assertAlmostEqual(by.cpu, cpu)

    def test_a_slower_machine_stretches_the_bounds_by_as_much(self) -> None:
        self.stretch(Spent(3.2, 3.3), Spent(1.6, 1.1), 2.0, 3.0)

    def test_a_faster_machine_leaves_the_bounds_as_they_are(self) -> None:
        self.stretch(Spent(0.1, 0.1), Spent(0.2, 0.24), 1.0, 1.0)

    def test_the_clock_and_the_processor_stretch_apart(self) -> None:
        self.stretch(Spent(4.8, 1.1), Spent(1.6, 1.1), 3.0, 1.0)


if __name__ == "__main__":
    unittest.main()
