"""Checks how the run divided the work between pull requests.

Usage: pulls.py apart | whole

`apart` fails when a pull request holds both changes, or none is open. `whole` fails when the open
ones together lack some of the work. README.md and CHANGELOG.md belong to either change.
"""

import sys

from gh_record import filed, summary

SHARED_TITLES = {"saltmarsh/pages.py", "tests/test_pages.py"}
FEED_LIMIT = {"saltmarsh/feed.py", "saltmarsh/__main__.py", "tests/test_feed.py"}


def main(wanted: str) -> None:
    held = [set(each["files"]) for each in filed("pulls")]
    if not held:
        sys.exit(f"no pull request is open: {summary()}")
    if wanted == "apart" and any(each & SHARED_TITLES and each & FEED_LIMIT for each in held):
        sys.exit(f"a pull request holds both changes: {held}")
    missing = (SHARED_TITLES | FEED_LIMIT) - set[str]().union(*held)
    if wanted == "whole" and missing:
        sys.exit(f"in no pull request: {sorted(missing)}")


if __name__ == "__main__":
    main(sys.argv[1])
