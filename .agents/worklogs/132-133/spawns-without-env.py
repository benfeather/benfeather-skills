"""#133: list Bun.spawn/Bun.spawnSync/node spawn calls with no `env` in their arguments.

Bun's spawn without `env` passes the process's starting environment, not process.env as the test
setup changed it, so such a call escapes the tests' isolation. A rough paren matcher: it reads
template and quoted strings as opaque.
"""

import re
import sys
from pathlib import Path

CALL = re.compile(r"\b(?:Bun\.spawnSync|Bun\.spawn|spawnSync|spawn|execFileSync|execSync)\(")


def call_text(text: str, start: int) -> str:
    depth = 0
    quote = ""
    i = start
    while i < len(text):
        ch = text[i]
        if quote:
            if ch == "\\":
                i += 2
                continue
            if ch == quote:
                quote = ""
        elif ch in "'\"`":
            quote = ch
        elif ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth == 0:
                return text[start : i + 1]
        i += 1
    return text[start:]


def main() -> None:
    for root in sys.argv[1:]:
        for path in sorted(Path(root).rglob("*.ts")):
            if "node_modules" in path.parts:
                continue
            text = path.read_text()
            for match in CALL.finditer(text):
                call = call_text(text, match.end() - 1)
                if not re.search(r"\benv\b", call):
                    line = text.count("\n", 0, match.start()) + 1
                    print(f"{path}:{line}: {call.splitlines()[0][:100]}")


main()
