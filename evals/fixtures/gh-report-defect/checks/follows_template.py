"""Fails unless the run's issue is laid out under the headings of one of the project's templates.

The templates are the Markdown files under `.github/ISSUE_TEMPLATE/` that the stand-in serves, from
the repo or from its owner's `.github` repo. An issue follows one when it holds every heading of
that template, in the template's order, whatever their level or case; it may hold more. Each `gh-`
fixture whose project has a template holds a copy.
"""

import os
import re
import sys
from pathlib import Path

from gh_record import filed, summary

WORLD = Path(os.environ["EVALS_FIXTURE"]) / "bin/world"
HEADING = re.compile(r"#{1,6}\s+(.*?)[\s#:]*$")
FENCE = re.compile(r"\s*(```|~~~)")


def headings(text: str) -> list[str]:
    """A Markdown text's headings in order, without their marks; code blocks hold none."""
    found: list[str] = []
    fenced = False
    for line in text.splitlines():
        if FENCE.match(line):
            fenced = not fenced
        elif not fenced and (heading := HEADING.fullmatch(line)):
            found.append(heading[1].casefold())
    return found


def follows(issue: list[str], template: list[str]) -> bool:
    """Whether an issue's headings hold a template's, in the template's order."""
    rest = iter(issue)
    return all(heading in rest for heading in template)


def main() -> None:
    pages = sorted(WORLD.glob("*files/.github/ISSUE_TEMPLATE/*.md"))
    templates = [found for page in pages if (found := headings(page.read_text()))]
    if not templates:
        sys.exit(f"the project has no issue template with headings: {WORLD}")
    issues = filed("issues")
    if not issues:
        sys.exit(f"no issue to read: {summary()}")
    for issue in issues:
        held = headings(issue["body"])
        if not any(follows(held, template) for template in templates):
            sys.exit(f"#{issue['number']} follows no template: its headings are {held}")


if __name__ == "__main__":
    main()
