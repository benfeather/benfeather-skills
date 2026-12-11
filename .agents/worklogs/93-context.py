"""Prints each gap a 93-gaps.sh listing names, with the source lines around it.
Usage: 93-context.py GAPS.txt FILE-SUBSTRING [RADIUS]"""

import re
import sys
from pathlib import Path


def main() -> None:
    listing, only = sys.argv[1], sys.argv[2]
    radius = int(sys.argv[3]) if len(sys.argv) > 3 else 3
    src = Path(__file__).resolve().parents[2] / "packages/godot-cli/src"
    current = None
    for line in Path(listing).read_text().splitlines():
        if line.startswith("== "):
            current = line[3:] if only in line else None
            if current:
                print(f"\n##### {current}")
            continue
        if current is None:
            continue
        match = re.match(r"\s*(\d+) (\S+)", line)
        if not match:
            continue
        at = int(match.group(1))
        lines = (src / current).read_text().splitlines()
        print(f"--- {at} {match.group(2)}")
        for n in range(max(1, at - radius), min(len(lines), at + radius) + 1):
            print(f"{'>' if n == at else ' '}{n:4} {lines[n - 1][:130]}")


main()
