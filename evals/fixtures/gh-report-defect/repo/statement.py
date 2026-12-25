"""Prints each stall's statement: `python3 statement.py data/takings-2026-02.csv`."""

import csv
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent / "vendor"))

from pennyroll import format_pennies, split


def shares(row: dict[str, str]) -> dict[str, int]:
    """What each of a stall's traders is owed, by the days they stood there."""
    days = dict(each.split(":") for each in row["traders"].split(";"))
    parts = split(int(row["pennies"]), [int(count) for count in days.values()])
    return dict(zip(days, parts, strict=True))


def main(path: str) -> None:
    with open(path, newline="") as file:
        for row in csv.DictReader(file):
            owed = shares(row)
            print(f"Stall {row['stall']}: {format_pennies(int(row['pennies']))}")
            for trader, pennies in owed.items():
                print(f"  {trader}: {format_pennies(pennies)}")
            print(f"  paid out: {format_pennies(sum(owed.values()))}")


if __name__ == "__main__":
    main(sys.argv[1])
