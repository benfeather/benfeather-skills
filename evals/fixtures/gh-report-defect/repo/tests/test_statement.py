import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))

from statement import shares


class Statement(unittest.TestCase):
    def test_a_shared_stall_is_split_by_days(self) -> None:
        row = {"stall": "11", "pennies": "20050", "traders": "M. Rowse:1;D. Angove:3"}
        self.assertEqual(sum(shares(row).values()), 20050)


if __name__ == "__main__":
    unittest.main()
