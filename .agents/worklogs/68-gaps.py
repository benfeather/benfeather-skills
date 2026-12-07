"""Lists each uncovered statement, function and branch arm in a coverage-final.json, with its
source line. Usage: 68-gaps.py COVERAGE.json [FILE-SUBSTRING]"""

import json
import sys


def main() -> None:
    data = json.load(open(sys.argv[1]))
    only = sys.argv[2] if len(sys.argv) > 2 else ""
    for path, cov in sorted(data.items()):
        if only not in path:
            continue
        lines = open(path).read().split("\n")
        gaps: dict[int, list[str]] = {}
        for k, hits in cov["s"].items():
            if hits == 0:
                gaps.setdefault(cov["statementMap"][k]["start"]["line"], []).append("s")
        for k, hits in cov["f"].items():
            if hits == 0:
                gaps.setdefault(cov["fnMap"][k]["loc"]["start"]["line"], []).append("f")
        for k, arms in cov["b"].items():
            br = cov["branchMap"][k]
            for i, hits in enumerate(arms):
                if hits == 0:
                    loc = br["locations"][i].get("start") or br["loc"]["start"]
                    gaps.setdefault(loc.get("line", br["line"]), []).append(f"b:{br['type']}#{i}")
        if gaps:
            print(f"== {path.split('/src/')[-1]}")
            for line in sorted(gaps):
                print(f"{line:4} {','.join(sorted(set(gaps[line])))[:30]:30} {lines[line - 1].strip()[:90]}")


main()
