#!/usr/bin/env python3
"""Tests that a fixture's copies of these scripts are the same as the ones here.

A fixture keeps a copy in its `checks/` so that its registration counts the script (#317). One
fixture links this file into its `tests/`, so the gate runs it.
"""

import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent


class Copies(unittest.TestCase):
    def test_each_is_the_same_as_its_original(self) -> None:
        originals = {path.name: path for path in HERE.iterdir() if path.suffix in {".py", ".sh"}}
        copies = [
            path
            for path in (HERE.parent / "fixtures").glob("*/checks/*")
            if path.name in originals and not path.is_symlink()
        ]
        self.assertTrue(copies)
        for copy in copies:
            with self.subTest(copy=str(copy.relative_to(HERE.parent))):
                self.assertEqual(copy.read_text(), originals[copy.name].read_text())


if __name__ == "__main__":
    unittest.main()
