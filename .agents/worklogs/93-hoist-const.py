"""Move a block (comment lines plus a const, ended by a blank line) that sits between a doc comment
and its function to above the doc comment: 93-hoist-const.py FILE NAME..."""
import re
import sys

path, names = sys.argv[1], sys.argv[2:]
text = open(path).read()
for name in names:
    pattern = re.compile(
        r"(?P<doc>/\*\*\n(?: \*.*\n)*? \*/\n)(?P<block>(?://.*\n)*const " + re.escape(name) + r"\b(?:.*\n)*?)\n(?=(?:export )?(?:async )?function )"
    )
    text, n = pattern.subn(lambda m: m["block"] + "\n" + m["doc"], text)
    print(path, name, n)
open(path, "w").write(text)
