"""Prints one source file's coverage from a Vitest JSON report: uncovered statements, lines and branch arms.

Usage: 121-cli-coverage.py REPORT FILE_SUFFIX [LINE...]
With LINEs, also prints every branch and statement entry that starts on those lines, with its hits.
"""

import json
import sys


def main() -> None:
    report_path, suffix, *wanted = sys.argv[1:]
    with open(report_path, encoding="utf-8") as handle:
        report = json.load(handle)
    name = next(key for key in report if key.endswith(suffix))
    data = report[name]
    lines = {data["statementMap"][k]["start"]["line"] for k, v in data["s"].items() if v == 0}
    arms = sorted(
        (data["branchMap"][k]["loc"]["start"]["line"], arm)
        for k, hits in data["b"].items()
        for arm, count in enumerate(hits)
        if count == 0
    )
    covered_arms = sum(1 for hits in data["b"].values() for count in hits if count > 0)
    total_arms = sum(len(hits) for hits in data["b"].values())
    print(f"{suffix}: statements {len(data['s'])}, uncovered lines {sorted(lines)}, "
          f"arms {covered_arms}/{total_arms}, uncovered arms {arms}")
    for line in map(int, wanted):
        for k, branch in data["branchMap"].items():
            if branch["loc"]["start"]["line"] == line:
                print(f"  line {line} branch {k} {branch['type']} hits {data['b'][k]}")
        for k, statement in data["statementMap"].items():
            if statement["start"]["line"] == line:
                print(f"  line {line} statement {k} hits {data['s'][k]}")


main()
