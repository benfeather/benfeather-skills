"""Counts how many trigger runs of each condition opened each skill, for `cohort.py`."""

import json
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Made:
    """A condition's skills, and the folders of the runs made under it."""

    skills: Sequence[str]
    folders: Sequence[Path]

    def opened(self) -> list[set[str | None]]:
        """The skills each run opened, with None for a skill file its log can't name."""
        logs = [json.loads((folder / "activation.json").read_text()) for folder in self.folders]
        return [{each["skill"] for each in log} for log in logs]


def openings(made: Mapping[str, Made]) -> list[str]:
    """A row per condition for each skill any run opened, then the skills none did."""
    opened = {name: each.opened() for name, each in made.items()}
    seen = {skill for runs in opened.values() for run in runs for skill in run}
    held = list(dict.fromkeys(skill for each in made.values() for skill in each.skills))
    short = {skill: skill.rpartition(":")[2] for skill in held}
    width = max((len(name) for name in made), default=0)
    rows = [
        f"{name:<{width}}  {short[skill]}: {sum(skill in run for run in runs)} of {len(runs)}"
        for skill in held
        if skill in seen
        for name, runs in opened.items()
        if skill in made[name].skills
    ]
    unnamed = [
        f"{name:<{width}}  {sum(None in run for run in runs)} runs opened files with no name logged"
        for name, runs in opened.items()
        if any(None in run for run in runs)
    ]
    never = [short[skill] for skill in held if skill not in seen]
    return [*rows, *unnamed, *([f"opened by no run: {', '.join(never)}"] if never else [])]
