"""A site's pages, one for each note."""

import re

from saltmarsh.notes import Note


def slug(title: str) -> str:
    """A title as a file name: `Low tide, again` is `low-tide-again`."""
    return re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")


def pages(notes: list[Note]) -> dict[str, str]:
    """Each page's text, by its file name; notes that share a title are numbered from the second."""
    named: dict[str, str] = {}
    for note in notes:
        name = slug(note.title)
        taken = 1
        while f"{name}.html" in named:
            taken += 1
            name = f"{slug(note.title)}-{taken}"
        named[f"{name}.html"] = page(note)
    return named


def page(note: Note) -> str:
    """A note as a page."""
    return f"<h1>{note.title}</h1>\n<p>{note.text}</p>\n"
