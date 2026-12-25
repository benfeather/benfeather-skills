"""`python3 -m heronlog <file>`, or `-` for standard input."""

import sys
from pathlib import Path

from heronlog import summarise

if __name__ == "__main__":
    name = sys.argv[1]
    text = sys.stdin.read() if name == "-" else Path(name).read_text()
    found = summarise(text.splitlines())
    for level, count in sorted(found.levels.items()):
        print(f"{level}: {count}")
    print(f"busiest hour: {found.busiest}")
