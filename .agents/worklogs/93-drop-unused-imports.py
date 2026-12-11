"""Drop the import names tsc reports unused (TS6133, TS6196) or whole unused import statements
(TS6192), in the header imports of the files it names. Run from the package: reads `bunx tsc`."""
import re
import subprocess
from collections import defaultdict

out = subprocess.run(["bunx", "tsc", "--noEmit", "-p", "."], capture_output=True, text=True).stdout
unused = defaultdict(set)
whole = defaultdict(set)
for m in re.finditer(r"^(\S+)\((\d+),\d+\): error TS(6133|6196|6192): (?:'(\w+)')?", out, re.M):
    if m[3] == "6192":
        whole[m[1]].add(int(m[2]))
    else:
        unused[m[1]].add((int(m[2]), m[4]))
for path in set(unused) | set(whole):
    text = open(path).read()
    lines = text.split("\n")
    for m in list(re.finditer(r"^import (?:(?!from ')[^;])*?from '[^']+'\n", text, re.M)):
        start = text[: m.start()].count("\n") + 1
        end = start + m[0].count("\n") - 1
        statement = m[0]
        if any(start <= n <= end for n in whole[path]):
            text = text.replace(statement, "", 1)
            continue
        names = {name for n, name in unused[path] if start <= n <= end}
        if not names:
            continue
        inner = re.search(r"\{([^}]*)\}", statement)
        if inner is None:
            continue
        kept = [s.strip() for s in inner[1].split(",") if s.strip() and re.sub(r"^type\s+|\s+as\s+\w+$", "", s.strip()) not in names and not re.search(r"\bas\s+(\w+)$", s.strip()) or (re.search(r"\bas\s+(\w+)$", s.strip()) and re.search(r"\bas\s+(\w+)$", s.strip())[1] not in names)]
        kept = [s for s in kept if s]
        if not kept:
            text = text.replace(statement, "", 1)
        else:
            text = text.replace(statement, statement[: inner.start()] + "{ " + ", ".join(kept) + " }" + statement[inner.end():], 1)
    open(path, "w").write(text)
    print("pruned", path)
