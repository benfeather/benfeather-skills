import unittest

from mossglyph import fit


class Fit(unittest.TestCase):
    def test_breaks_between_words(self) -> None:
        self.assertEqual(
            fit("Rosa rugosa, plant by April", 12), ["Rosa rugosa,", "plant by", "April"]
        )


if __name__ == "__main__":
    unittest.main()
