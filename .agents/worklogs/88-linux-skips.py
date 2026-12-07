"""Turns godot-cli's Linux-only `it.skipIf(...)` tests into tests/support/linux.ts's noted skips.

Usage: python3 88-linux-skips.py <packages/godot-cli>. Idempotent: a converted file has no match.
"""

import re
import sys
from pathlib import Path

root = Path(sys.argv[1])
godot = "isolation && Bun.which(process.env['GODOT'] ?? 'godot') !== null"
xvfb = "isolation && Bun.which('Xvfb') !== null"

# it.skipIf(<condition>)( -> the shared it that notes the skip
shared = {
    "!isolation": "inNamespace",
    "!procfs": "withProcfs",
    "!namespaces": "inPidNamespaces",
}
# a file's own condition variable, declared as `const <name> = <expr>`
own_godot = {"canRun": godot}
own_xvfb = {"hasXvfb": xvfb, "canDraw": xvfb}


def support_import(path: Path) -> str:
    depth = len(path.relative_to(root / "tests").parts) - 1
    return ("../" * depth or "./") + "support/linux.ts"


for path in sorted((root / "tests").rglob("*.test.ts")):
    text = path.read_text()
    used: set[str] = set()
    for cond, name in shared.items():
        new = text.replace(f"it.skipIf({cond})", name)
        if new != text:
            used.add(name)
            text = new
    for var, expr in {**own_godot, **own_xvfb}.items():
        decl = f"const {var} = {expr}\n"
        if decl in text and f"it.skipIf(!{var})" in text:
            name = "withGodot" if var in own_godot else "withXvfb"
            text = text.replace(f"it.skipIf(!{var})", name)
            if not re.search(rf"\b{var}\b", text.replace(decl, "")):
                text = text.replace(decl, "")
            used.add(name)
    if not used:
        continue
    names = ", ".join(sorted(used))
    line = f"import {{ {names} }} from '{support_import(path)}'\n"
    # after the last line of the leading import block (a fixture string may hold import lines)
    lines = text.splitlines(keepends=True)
    last = 0
    for i, l in enumerate(lines):
        if l.startswith(("import ", "} from ")):
            last = i
        elif l.strip() and not l.startswith((" ", "//", "}")):
            break
    lines.insert(last + 1, line)
    path.write_text("".join(lines))
    print(path.relative_to(root), names)
