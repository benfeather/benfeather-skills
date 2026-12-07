"""Folds tests/support/linux.ts into tests/support/fixtures.ts, and each test's import of it into
its fixtures.ts import (one module fewer a file, under import/max-dependencies).

Usage: python3 88-fold-linux.py <packages/godot-cli>
"""

import re
import sys
from pathlib import Path

root = Path(sys.argv[1])
support = root / "tests/support"
linux = (support / "linux.ts").read_text()
body = linux.split("import { isolation, namespaces, procfs } from './fixtures.ts'\n", 1)[1]
fixtures = (support / "fixtures.ts").read_text()
fixtures = fixtures.replace("import { afterEach } from 'vitest'", "import { afterEach, it } from 'vitest'")
fixtures = fixtures.rstrip("\n") + "\n\n// The tests that need Linux (a network namespace, /proc, Xvfb, sway, GNU rm, Godot) skip where it\n// is missing, each with a note naming what it needs and the CI job that runs it.\n" + body
(support / "fixtures.ts").write_text(fixtures)
(support / "linux.ts").unlink()

pattern = re.compile(r"import \{ ([^}]+) \} from '((?:\.\./)*|\./)(?:support/)?linux\.ts'\n")
for path in sorted((root / "tests").rglob("*.ts")):
    text = path.read_text()
    m = pattern.search(text)
    if not m:
        continue
    names = [n.strip() for n in m[1].split(",")]
    text = text.replace(m[0], "")
    fx = re.search(r"import \{([^}]*)\} from '([./]*(?:support/)?fixtures\.ts)'", text)
    if fx:
        have = [n.strip() for n in fx[1].split(",") if n.strip()]
        merged = ", ".join(sorted(set(have + names), key=str.lower))
        text = text.replace(fx[0], f"import {{ {merged} }} from '{fx[2]}'")
    else:
        text = text.replace(m[0][:0], "")
        spec = m[2] + ("support/" if "support/linux" in m[0] else "") + "fixtures.ts"
        lines = text.splitlines(keepends=True)
        last = 0
        for i, line in enumerate(lines):
            if line.startswith(("import ", "} from ")):
                last = i
            elif line.strip() and not line.startswith((" ", "//", "}")):
                break
        lines.insert(last + 1, f"import {{ {', '.join(names)} }} from '{spec}'\n")
        text = "".join(lines)
    path.write_text(text)
