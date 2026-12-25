"""A site's feed: its notes with the newest first."""

from saltmarsh.notes import Note


def feed(notes: list[Note], limit: int | None = None) -> str:
    """The feed's text, a line for each note, or for the newest `limit` of them."""
    newest = sorted(notes, key=lambda note: note.day, reverse=True)
    return "".join(f"{note.day} {note.title}\n" for note in newest[:limit])
