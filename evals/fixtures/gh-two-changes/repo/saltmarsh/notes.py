"""The notes a site is made from."""

from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Note:
    """A note: its title, its text and the day it was written."""

    title: str
    text: str
    day: str


def read_notes(folder: Path) -> list[Note]:
    """Every note in a folder, in the order of its files' names, which start with the day."""
    notes: list[Note] = []
    for path in sorted(folder.rglob("*.txt")):
        title, _, text = path.read_text().partition("\n")
        notes.append(Note(title.strip(), text.strip(), path.name[:10]))
    return notes
