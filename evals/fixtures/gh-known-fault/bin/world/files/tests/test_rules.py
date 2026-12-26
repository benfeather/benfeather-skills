import unittest
from datetime import date

from tidecal import monthly


class Monthly(unittest.TestCase):
    def test_a_short_month_gives_its_last_day(self) -> None:
        self.assertEqual(list(monthly(date(2026, 1, 31), 2))[1], date(2026, 2, 28))


if __name__ == "__main__":
    unittest.main()
