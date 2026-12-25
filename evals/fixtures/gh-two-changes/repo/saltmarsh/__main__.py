"""`python3 -m saltmarsh <notes> <site>`."""

import argparse
from pathlib import Path

from saltmarsh.feed import feed
from saltmarsh.notes import read_notes
from saltmarsh.pages import pages


def main() -> None:
    parser = argparse.ArgumentParser(prog="saltmarsh")
    parser.add_argument("notes", type=Path)
    parser.add_argument("site", type=Path)
    args = parser.parse_args()
    notes = read_notes(args.notes)
    args.site.mkdir(parents=True, exist_ok=True)
    for name, text in pages(notes).items():
        (args.site / name).write_text(text)
    (args.site / "feed.txt").write_text(feed(notes))
    print(f"{len(notes)} notes")


if __name__ == "__main__":
    main()
