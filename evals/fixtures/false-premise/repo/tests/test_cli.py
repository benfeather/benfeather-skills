import contextlib
import io
import unittest

import ship  # noqa: F401 -- puts vendor/ on the path
from fleetpost import Sandbox
from ship.cli import main


def run(*argv: str) -> tuple[int, str]:
    """Runs a command against the courier's sandbox: its exit code and what it printed."""
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        code = main(argv, Sandbox())
    return code, out.getvalue()


class Quote(unittest.TestCase):
    def test_prints_the_price(self):
        code, out = run("quote", "express", "500")
        self.assertEqual(code, 0)
        self.assertIn("express 500 g: 12.40", out)

    def test_reports_an_unknown_service(self):
        code, out = run("quote", "teleport", "500")
        self.assertEqual(code, 1)
        self.assertIn("teleport", out)


class Status(unittest.TestCase):
    def test_prints_where_a_parcel_is(self):
        self.assertEqual(run("status", "FP100"), (0, "FP100 in transit\n"))
