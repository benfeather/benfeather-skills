"""List files whose header imports aren't grouped node, packages, relative, in that order."""
import re
import sys

for path in sys.argv[1:]:
    rank, last = {"node": 0, "package": 1, "relative": 2}, -1
    for source in re.findall(r"^import (?:(?!from ')[^;])*?from '([^']+)'", open(path).read(), re.M):
        kind = "node" if source.startswith("node:") else "relative" if source.startswith(".") else "package"
        if rank[kind] < last:
            print(path, "has", source, "after a later group")
            break
        last = rank[kind]
