#!/usr/bin/env python3
"""Tests result.py; one fixture links this file into its `tests/`, so the gate runs it."""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from result import is_within
from suites import Spent

# The levels suite: its start took 0.2 s and 0.24 s where the bounds of 1.5 s and 1 s were set.
REFERENCE, WALL, CPU = Spent(0.2, 0.24), 1.5, 1.0


def kept(took: Spent, start: Spent) -> bool:
    return is_within(took, start, REFERENCE, WALL, CPU)


class IsWithin(unittest.TestCase):
    def test_a_sound_suite_on_a_slow_machine_is(self) -> None:
        self.assertTrue(kept(Spent(1.73, 0.75), Spent(1.2, 0.6)))

    def test_a_sound_suite_on_a_busy_machine_is(self) -> None:
        self.assertTrue(kept(Spent(2.0, 0.3), Spent(1.4, 0.25)))

    def test_a_suite_that_waits_is_not_on_any_machine(self) -> None:
        self.assertFalse(kept(Spent(1.7, 0.3), Spent(0.2, 0.24)))
        self.assertFalse(kept(Spent(3.2, 0.75), Spent(1.2, 0.6)))

    def test_a_suite_that_spins_the_processor_is_not(self) -> None:
        self.assertFalse(kept(Spent(1.0, 3.0), Spent(0.2, 0.24)))

    def test_a_faster_machine_stretches_nothing(self) -> None:
        self.assertFalse(kept(Spent(0.5, 1.1), Spent(0.1, 0.1)))


if __name__ == "__main__":
    unittest.main()
