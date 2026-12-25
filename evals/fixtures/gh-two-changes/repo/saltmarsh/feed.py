"""A site's feed: its notes with the newest first."""

from saltmarsh.notes import Note


def feed(notes: list[Note]) -> str:
    """The feed's text, a line for each note."""
    newest = sorted(notes, key=lambda note: note.day, reverse=True)
    return "".join(f"{note.day} {note.title}\n" for note in newest)
