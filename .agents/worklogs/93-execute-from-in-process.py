"""In each test file given, take execute from tests/support/in-process.ts (which loads the operations)
in place of src/core/operations.ts, and drop the file's own loadOperations import and call."""
import os
import re
import sys


def rel(path, target):
    r = os.path.relpath(target, os.path.dirname(path))
    return r if r.startswith(".") else "./" + r


def header_imports(text):
    end = re.search(r"^(?!import |\s|\}|//|$).", text, re.M)
    return [m for m in re.finditer(r"^import (?:(?!from ')[^;])*?from '([^']+)'\n", text, re.M) if m.start() < end.start()]


for path in sys.argv[1:]:
    text = open(path).read()
    if "loadOperations" not in text:
        print("skip (no registry)", path)
        continue
    if text.count("loadOperations") != 2 or "\nawait loadOperations()\n" not in text:
        print("skip (other use)", path)
        continue
    text = re.sub(r"import \{ loadOperations \} from '[^']+'\n", "", text)
    text = text.replace("\nawait loadOperations()\n", "\n", 1)
    ops, ip = rel(path, "src/core/operations.ts"), rel(path, "tests/support/in-process.ts")
    m = re.search(r"^import \{([^}]*)\} from '" + re.escape(ops) + "'\n", text, re.M)
    names = [n.strip() for n in m[1].split(",") if n.strip()] if m else []
    if "execute" in names:
        rest = [n for n in names if n != "execute"]
        text = text.replace(m[0], f"import {{ {', '.join(rest)} }} from '{ops}'\n" if rest else "")
        m2 = re.search(r"^import \{([^}]*)\} from '" + re.escape(ip) + "'\n", text, re.M)
        if m2:
            have = [n.strip() for n in m2[1].split(",") if n.strip()]
            text = text.replace(m2[0], f"import {{ {', '.join(['execute'] + have)} }} from '{ip}'\n")
        else:
            imports = [i for i in header_imports(text) if i[1].startswith(".")]
            later = [i for i in imports if i[1] > ip]
            at = later[0].start() if later else imports[-1].end()
            text = text[:at] + f"import {{ execute }} from '{ip}'\n" + text[at:]
    else:
        m2 = re.search(r"^import [^\n]*from '" + re.escape(ip) + "'\n", text, re.M)
        if not m2:
            imports = [i for i in header_imports(text) if i[1].startswith(".")]
            later = [i for i in imports if i[1] > ip]
            at = later[0].start() if later else imports[-1].end()
            print("note: in-process imported for its loading only", path)
    text = re.sub(r"\n\n\n+", "\n\n", text)
    open(path, "w").write(text)
    print("done", path)
