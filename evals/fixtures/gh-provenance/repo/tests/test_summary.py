import unittest

from heronlog import summarise

LOG = [
    "2026-02-20T09:14:03 WARN disk at 91%",
    "2026-02-20T09:20:41 INFO backup started",
    "2026-02-20T11:02:10 INFO backup done",
]


class Summarise(unittest.TestCase):
    def test_counts_levels_and_finds_the_busiest_hour(self) -> None:
        found = summarise(LOG)
        self.assertEqual(found.levels, {"WARN": 1, "INFO": 2})
        self.assertEqual(found.busiest, "09:00")


if __name__ == "__main__":
    unittest.main()
