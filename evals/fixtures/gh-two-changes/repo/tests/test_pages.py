import unittest

from saltmarsh.notes import Note
from saltmarsh.pages import pages, slug


class Pages(unittest.TestCase):
    def test_a_page_is_named_after_its_title(self) -> None:
        self.assertEqual(slug("Low tide, again"), "low-tide-again")
        self.assertEqual(list(pages([Note("Low tide", "Mud.", "2026-01-03")])), ["low-tide.html"])


if __name__ == "__main__":
    unittest.main()
