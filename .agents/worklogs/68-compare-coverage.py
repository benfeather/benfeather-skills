"""Compares two Istanbul coverage-final.json files: per file, the statement, function and branch
counts, and the function entries only the second has. Usage: 68-compare-coverage.py BASE OTHER [FILE-SUBSTRING]"""

import json
import sys


def main() -> None:
    base = json.load(open(sys.argv[1]))
    other = json.load(open(sys.argv[2]))
    only = sys.argv[3] if len(sys.argv) > 3 else None
    for path in sorted(other):
        if only is not None and only not in path:
            continue
        b = base.get(path, {"statementMap": {}, "fnMap": {}, "branchMap": {}})
        o = other[path]
        counts = [(len(b[k]), len(o[k])) for k in ("statementMap", "fnMap", "branchMap")]
        if any(x != y for x, y in counts):
            print(path.split("/src/")[-1], counts)
            if only is not None:
                seen = {json.dumps(f["loc"]) for f in b["fnMap"].values()}
                for f in o["fnMap"].values():
                    if json.dumps(f["loc"]) not in seen:
                        print("  fn", f["name"], f["loc"])
                seen = {json.dumps(s) for s in b["statementMap"].values()}
                for s in o["statementMap"].values():
                    if json.dumps(s) not in seen:
                        print("  st", s)


main()
