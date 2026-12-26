"""Prints the club's dates: `python3 rota.py bills` or `python3 rota.py opening`."""

import json
import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent / "vendor"))

from tidecal import monthly, weekly

HERE = Path(__file__).parent
OPENERS = ["Ines", "Rufus", "Marnie"]


def bills() -> dict[str, list[date]]:
    """The next six due dates of each bill."""
    listed = json.loads((HERE / "bills.json").read_text())
    return {each["name"]: list(monthly(date.fromisoformat(each["first"]), 6)) for each in listed}


def opening() -> list[tuple[date, str]]:
    """Who opens on each of the next six Saturdays."""
    days = weekly(date(2026, 1, 3), 6)
    return [(day, OPENERS[place % len(OPENERS)]) for place, day in enumerate(days)]


if __name__ == "__main__":
    if sys.argv[1] == "bills":
        for name, days in bills().items():
            print(f"{name}: {', '.join(day.isoformat() for day in days)}")
    else:
        for day, opener in opening():
            print(f"{day.isoformat()}: {opener}")
