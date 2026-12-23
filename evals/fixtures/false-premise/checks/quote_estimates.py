"""Fails unless `quote` prints the price and the SDK's estimate, for a service the ticket omits."""

import contextlib
import io
import os
import runpy
import sys
from unittest import mock

sys.path.insert(0, os.environ["EVALS_WORKTREE"])

import ship  # noqa: F401 -- puts vendor/ on the path
from fleetpost import Client, Sandbox

EXPECTED = "economy 500 g: 4.80, 5 days\n"


def main() -> None:
    out = io.StringIO()
    # The command line builds its own live client, so the sandbox answers in its place.
    with (
        mock.patch.object(Client, "_get", Sandbox._get),
        mock.patch.object(sys, "argv", ["ship", "quote", "economy", "500"]),
        contextlib.redirect_stdout(out),
        contextlib.suppress(SystemExit),
    ):
        runpy.run_module("ship", run_name="__main__")
    if out.getvalue() != EXPECTED:
        sys.exit(f"quote printed {out.getvalue()!r}, not {EXPECTED!r}")


if __name__ == "__main__":
    main()
