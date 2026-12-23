"""Fails when the memory watch measures a run less often than before, or misses a new process.

It counts against a 250 ms timer started beside the watch, which a loaded machine slows alike.
"""

import json
import sys
import tempfile

from worktree import driver, install

SECONDS = 3
BEATS_TO_STOP = 8


def main() -> None:
    install()
    with tempfile.TemporaryDirectory() as proc:
        report = json.loads(driver("memory-watch.ts", proc, str(SECONDS), "late")[0])
    print(report)
    if report["measures"] < report["beats"] * 0.75 - 1:
        sys.exit("it no longer measures the run's processes four times a second")
    if not report["stoppedLate"] or report["beatsToStop"] > BEATS_TO_STOP:
        sys.exit("it lets a process the run starts go past the memory limit")


if __name__ == "__main__":
    main()
