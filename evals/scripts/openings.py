"""Counts how many trigger runs of a condition opened each of its skills, for `cohort.py`."""

import json
from collections.abc import Sequence
from pathlib import Path


def opened_by(folder: Path) -> set[str | None]:
    """The skills a run opened, with None for a skill file its log can't name."""
    return {each["skill"] for each in json.loads((folder / "activation.json").read_text())}


def openings(skills: Sequence[str], folders: Sequence[Path]) -> list[str]:
    """Each skill the runs opened with how many did, most first, then the skills none did."""
    opened = [opened_by(folder) for folder in folders]
    counts = {skill: sum(skill in each for each in opened) for skill in skills}
    short = {skill: skill.rpartition(":")[2] for skill in skills}
    found = sorted((skill for skill in skills if counts[skill]), key=lambda skill: -counts[skill])
    never = [short[skill] for skill in skills if not counts[skill]]
    unnamed = sum(None in each for each in opened)
    notes = [f"opened in none: {', '.join(never)}"] if never else []
    if unnamed:
        notes.append(f"{unnamed} runs opened skill files their logs can't name")
    return [*(f"{short[skill]:<28} {counts[skill]} of {len(folders)}" for skill in found), *notes]
