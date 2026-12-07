"""Drops the import specifiers tsc reports unused (TS6133 on an import line, TS6192).

Usage: (cd <package> && bunx tsc --noEmit) | python3 88-drop-unused-imports.py <package>
Only touches single-line `import { ... } from` declarations; prints what it could not fix.
"""

import re
import sys
from collections import defaultdict
from pathlib import Path

root = Path(sys.argv[1])
unused: dict[str, set[tuple[int, str]]] = defaultdict(set)
whole: dict[str, set[int]] = defaultdict(set)
for line in sys.stdin:
    if m := re.match(r"(.+?)\((\d+),\d+\): error TS6133: '(\w+)'", line):
        unused[m[1]].add((int(m[2]), m[3]))
    elif m := re.match(r"(.+?)\((\d+),\d+\): error TS6192", line):
        whole[m[1]].add(int(m[2]))

for file in sorted(set(unused) | set(whole)):
    path = root / file
    lines = path.read_text().splitlines(keepends=True)
    for n in whole[file]:
        lines[n - 1] = ""
    for n, name in unused[file]:
        text = lines[n - 1]
        m = re.match(r"(import (?:type )?\{)([^}]*)(\} from .*\n)", text)
        if not m:
            print(f"left {file}:{n} {name}")
            continue
        names = [s.strip() for s in m[2].split(",") if s.strip()]
        names = [s for s in names if re.sub(r"^type ", "", s).split(" as ")[-1] != name]
        lines[n - 1] = f"{m[1]} {', '.join(names)} {m[3]}" if names else ""
    path.write_text("".join(lines))
