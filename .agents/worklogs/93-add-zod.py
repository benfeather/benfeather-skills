"""Add `import { z } from 'zod'` to each file given, in its packages group, unless it has one."""
import re
import sys

LINE = "import { z } from 'zod'\n"
for path in sys.argv[1:]:
    with open(path) as f:
        lines = f.readlines()
    # Each import statement's start line and its source, multi-line imports included.
    starts = []
    i = 0
    while i < len(lines):
        if lines[i].startswith("import "):
            j = i
            while not re.search(r"from '[^']+'|^import '[^']+'", lines[j]):
                j += 1
            source = re.search(r"'([^']+)'", lines[j]).group(1)
            starts.append((i, j, source))
            i = j + 1
        elif starts and lines[i].strip() and not lines[i].lstrip().startswith("//"):
            break  # the header's imports end at its first statement
        else:
            i += 1
    statements = ["".join(lines[i : j + 1]) for i, j, _ in starts]
    if any(re.search(r"\{[^}]*\bz\b[^}]*\}", text) for text in statements):
        continue
    kind = lambda s: 0 if s.startswith("node:") else 2 if s.startswith(".") else 1
    packages = [(i, j, s) for i, j, s in starts if kind(s) == 1]
    if packages:
        after = [(i, j) for i, j, s in packages if s < "zod"]
        if after:
            at = after[-1][1] + 1
        else:
            at = packages[0][0]
        lines.insert(at, LINE)
    else:
        nodes = [j for i, j, s in starts if kind(s) == 0]
        if nodes:
            lines.insert(nodes[-1] + 1, "\n" + LINE)
        else:
            first = starts[0][0]
            lines.insert(first, LINE + "\n")
    with open(path, "w") as f:
        f.writelines(lines)
    print("zod added to", path)
