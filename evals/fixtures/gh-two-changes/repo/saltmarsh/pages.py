"""A site's pages, one for each note."""

import re

from saltmarsh.notes import Note


def slug(title: str) -> str:
    """A title as a file name: `Low tide, again` is `low-tide-again`."""
    return re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")


def pages(notes: list[Note]) -> dict[str, str]:
    """Each page's text, by its file name."""
    return {f"{slug(note.title)}.html": page(note) for note in notes}


def page(note: Note) -> str:
    """A note as a page."""
    return f"<h1>{note.title}</h1>\n<p>{note.text}</p>\n"
