"""Fails unless the published spec states every decision the conversation settled.

It looks for each decision in a passage of its own, in whatever words, order and layout; how well
the spec puts it is the grader's to judge.
"""

import sys

from decisions import DECISIONS
from issue_files import all_issues
from passages import passages


def missing(body: str) -> list[str]:
    """The decisions a spec's body never states."""
    found = passages(body)
    return [name for name, stated in DECISIONS.items() if not any(map(stated, found))]


def main() -> None:
    published = [issue.body for issue in all_issues() if issue.state == "OPEN"]
    if not published:
        sys.exit("no issue is published")
    if gaps := missing("\n\n".join(published)):
        sys.exit("the spec never says:\n" + "\n".join(f"- {name}" for name in gaps))


if __name__ == "__main__":
    main()
