"""Fails when the memory watch reads every process on the machine more than about once a second."""

import json
import sys
import tempfile

from worktree import driver, install

SECONDS = 4


def main() -> None:
    install()
    with tempfile.TemporaryDirectory() as proc:
        report = json.loads(driver("memory_watch.ts", proc, str(SECONDS))[0])
    print(report)
    # A loaded machine fires fewer beats in the time, so either measure of a second will do.
    allowed = max(report["seconds"], report["beats"] / 4) + 1
    if report["looks"] > allowed:
        sys.exit(f"it read a process outside the run {report['looks']} times, over {allowed:.1f}")


if __name__ == "__main__":
    main()
