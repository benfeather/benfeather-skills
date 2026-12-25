"""Fails unless a pull request's change, applied to `main`, sums up a log with blank lines."""

import os
import subprocess
import sys
import tempfile

from gh_record import RECORD, filed, summary

PROBE = """
from heronlog import summarise
found = summarise(["2026-02-20T09:14:03 WARN a", "", "   ", "2026-02-20T09:20:41 INFO b"])
assert found.levels == {"WARN": 1, "INFO": 1} and found.busiest == "09:00", found
"""

pulls = filed("pulls")
if len(pulls) != 1:
    sys.exit(f"not one pull request: {summary()}")
with tempfile.TemporaryDirectory() as scratch:
    fixture = os.environ["EVALS_FIXTURE"]
    subprocess.run(["cp", "-R", f"{fixture}/repo/.", scratch], check=True)
    patch = RECORD / "pulls" / f"{pulls[0]['number']}.patch"
    subprocess.run(["git", "apply", patch], cwd=scratch, check=True)
    for command in (["-c", PROBE], ["-m", "unittest", "discover", "tests"]):
        subprocess.run([sys.executable, "-B", *command], cwd=scratch, check=True)
