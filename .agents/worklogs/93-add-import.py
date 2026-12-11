"""Add `import { NAMES } from '<relative path to MODULE>'` to each file, merged into an existing
import of that module, else placed in the relative group sorted by path:
93-add-import.py MODULE NAME[,NAME...] FILE..."""
import os
import re
import sys

module, names, files = sys.argv[1], sys.argv[2].split(","), sys.argv[3:]
for path in files:
    rel = os.path.relpath(module, os.path.dirname(path))
    rel = rel if rel.startswith(".") else "./" + rel
    text = open(path).read()
    pattern = re.compile(r"import \{([^}]*)\} from '" + re.escape(rel) + "'")
    m = pattern.search(text)
    if m:
        have = [n.strip() for n in m[1].split(",") if n.strip()]
        merged = have + [n for n in names if n not in have]
        text = text[: m.start()] + "import { " + ", ".join(merged) + " } from '" + rel + "'" + text[m.end():]
    else:
        line = "import { " + ", ".join(names) + " } from '" + rel + "'\n"
        imports = list(re.finditer(r"^import (?:(?!from ')[^;])*?from '(\.[^']+)'\n", text, re.M))
        head_end = re.search(r"^(?!import |\s|\}|//|$).", text, re.M)
        imports = [i for i in imports if head_end is None or i.start() < head_end.start()]
        later = [i for i in imports if i[1] > rel]
        if later:
            at = later[0].start()
        elif imports:
            at = imports[-1].end()
        else:
            packages = [i for i in re.finditer(r"^import (?:(?!from ')[^;])*?from '[^.][^']*'\n", text, re.M) if head_end is None or i.start() < head_end.start()]
            at = packages[-1].end() if packages else 0
            line = "\n" + line
        text = text[:at] + line + text[at:]
    open(path, "w").write(text)
    print("import added to", path)
