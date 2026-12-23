import unittest

from mailer.render import render


class Render(unittest.TestCase):
    def test_fills_in_each_value(self):
        self.assertEqual(render("{{a}} and {{b}}", {"a": "1", "b": "2"}), "1 and 2")

    def test_fills_in_a_value_used_twice(self):
        self.assertEqual(render("{{a}}{{a}}", {"a": "1"}), "11")
