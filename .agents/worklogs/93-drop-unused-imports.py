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


def local_name(spec):
    alias = re.search(r"\bas\s+(\w+)$", spec)
    return alias[1] if alias else re.sub(r"^type\s+", "", spec)


for path in set(unused) | set(whole):
    original = open(path).read()
    text = original
    for m in list(re.finditer(r"^import (?:(?!from ')[^;])*?from '[^']+'\n", original, re.M)):
        start = original[: m.start()].count("\n") + 1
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
        specs = [spec.strip() for spec in inner[1].split(",") if spec.strip()]
        kept = [spec for spec in specs if local_name(spec) not in names]
        if not kept:
            text = text.replace(statement, "", 1)
        else:
            text = text.replace(statement, statement[: inner.start()] + "{ " + ", ".join(kept) + " }" + statement[inner.end():], 1)
    open(path, "w").write(text)
    print("pruned", path)
