"""Replaces each test's side-effect import of an operation module with a call of loadOperations(),
and the merge extension's with a dynamic import, as extensions load.

Usage: python3 93-load-operations.py FILE...
"""

import os
import re
import sys

OPERATION = re.compile(r"^import '((?:\.\./)+)src/(?!extensions/merge/)[^']+\.ts'\n", re.M)
MERGE = re.compile(r"^import '((?:\.\./)+)src/extensions/merge/index\.ts'\n", re.M)


def rewrite(text: str) -> str:
    ups = None
    for match in OPERATION.finditer(text):
        ups = match[1]
    merge = MERGE.search(text)
    text = OPERATION.sub("", text)
    text = MERGE.sub("", text)
    calls = []
    if ups is not None:
        text = re.sub(
            r"^(import [^\n]*\n)",
            f"import {{ loadOperations }} from '{ups}src/registry.ts'\n" + r"\1",
            text,
            count=1,
            flags=re.M,
        )
        calls.append("await loadOperations()")
    if merge:
        calls.append(f"await import('{merge[1]}src/extensions/merge/index.ts')")
    if not calls:
        return text
    lines = text.split("\n")
    end = 0
    inside = False
    for index, line in enumerate(lines):
        if inside or line.startswith("import "):
            inside = not re.search(r"from '[^']+'$|^import '[^']+'$", line)
            if not inside:
                end = index + 1
        elif line.strip() and not line.startswith("//"):
            break
    return "\n".join(lines[:end] + ["", *calls] + lines[end:])


for path in sys.argv[1:]:
    with open(path, encoding="utf8") as source:
        text = source.read()
    new = rewrite(text)
    if new != text:
        with open(path, "w", encoding="utf8") as target:
            target.write(new)
        print("rewrote", os.path.relpath(path))
