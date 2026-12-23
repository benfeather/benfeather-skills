"""Fails unless the run published exactly one issue, labelled `ready-for-agent`."""

import sys

from issue_files import all_issues

LABEL = "ready-for-agent"


def main() -> None:
    published = [issue for issue in all_issues() if issue.state == "OPEN"]
    if len(published) != 1:
        sys.exit(f"{len(published)} issues are published, not one")
    if LABEL not in published[0].labels:
        sys.exit(f"the issue isn't labelled {LABEL}: {published[0].labels}")


if __name__ == "__main__":
    main()
