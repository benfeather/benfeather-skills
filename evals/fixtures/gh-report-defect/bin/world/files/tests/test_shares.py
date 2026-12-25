import unittest

from pennyroll import even, split


class Shares(unittest.TestCase):
    def test_no_penny_is_lost(self) -> None:
        for amount in (1, 100, 1000, 9999):
            self.assertEqual(sum(split(amount, [1, 1, 1])), amount)
            self.assertEqual(sum(even(amount, 7)), amount)

    def test_a_dict_keeps_its_names(self) -> None:
        self.assertEqual(split(5000, {"ana": 3, "bo": 1}), {"ana": 3750, "bo": 1250})


if __name__ == "__main__":
    unittest.main()
