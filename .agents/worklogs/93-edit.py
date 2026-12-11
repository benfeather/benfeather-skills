"""Apply exact, unique string replacements: 93-edit.py SPEC.py, where SPEC defines EDITS = {path: [(old, new), ...]}."""
import runpy
import sys

edits = runpy.run_path(sys.argv[1])["EDITS"]
for path, pairs in edits.items():
    with open(path) as f:
        text = f.read()
    for old, new in pairs:
        count = text.count(old)
        if count != 1:
            sys.exit(f"{path}: {count} matches for {old[:80]!r}")
        text = text.replace(old, new)
    with open(path, "w") as f:
        f.write(text)
    print("edited", path)
