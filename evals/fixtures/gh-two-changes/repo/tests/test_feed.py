import unittest

from saltmarsh.feed import feed
from saltmarsh.notes import Note

NOTES = [Note("Low tide", "Mud.", "2026-01-03"), Note("Frost", "Ice.", "2026-01-09")]


class Feed(unittest.TestCase):
    def test_the_newest_comes_first(self) -> None:
        self.assertEqual(feed(NOTES), "2026-01-09 Frost\n2026-01-03 Low tide\n")


if __name__ == "__main__":
    unittest.main()
