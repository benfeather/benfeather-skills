"""Insert an `eslint/no-await-in-loop` disable with its reason above each flagged line of an oxlint
report: 93-await-reasons.py LINT_REPORT REASONS.json, where REASONS maps a path (relative to the
repo) to [[substring of the flagged line, reason], ...]; an unmatched flag is listed, not fixed."""
import json
import re
import sys
from collections import defaultdict

report, reasons_file = sys.argv[1], sys.argv[2]
reasons = json.load(open(reasons_file))
flags = defaultdict(set)
for line in open(report):
    m = re.match(r"^(\S+?):(\d+):\d+: error eslint\(no-await-in-loop\)", line)
    if m:
        flags[m[1]].add(int(m[2]))
for path, lines in flags.items():
    text = open(path).read().split("\n")
    done = set()
    for n in sorted(lines, reverse=True):
        target = text[n - 1]
        if "oxlint-disable-next-line eslint/no-await-in-loop" in text[n - 2]:
            continue
        reason = next((r for sub, r in reasons.get(path, []) if sub in target), None)
        if reason is None:
            print("unmatched", f"{path}:{n}", target.strip())
            continue
        indent = re.match(r"\s*", target)[0]
        text.insert(n - 1, f"{indent}// oxlint-disable-next-line eslint/no-await-in-loop -- {reason}")
        done.add(n)
    open(path, "w").write("\n".join(text))
    print(path, len(done))
