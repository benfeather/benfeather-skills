"""Replaces each `process.env` oxlint's node/no-process-env flags with `ownEnv()`, importing it.

Usage: python3 93-own-env.py LINT_OUTPUT  (oxlint's default output, run from the repository root)
"""

import re
import sys
from collections import defaultdict

RUNTIME = "@benfeather-skills/engine-runtime"


def sites(lint_path: str) -> dict[str, list[tuple[int, int]]]:
    found: dict[str, list[tuple[int, int]]] = defaultdict(list)
    pattern = re.compile(r"^(packages/godot-cli/[^:]+):(\d+):(\d+): error node\(no-process-env\)")
    with open(lint_path, encoding="utf8") as lint:
        for line in lint:
            match = pattern.match(line)
            if match:
                found[match[1]].append((int(match[2]), int(match[3])))
    return found


def add_import(text: str) -> str:
    named = re.compile(r"^import \{([^}]*)\} from '" + re.escape(RUNTIME) + r"'$", re.M | re.S)
    match = named.search(text)
    if match and "ownEnv" not in match[1]:
        names = match[1].strip().rstrip(",")
        return text[: match.start(1)] + f" {names}, ownEnv " + text[match.end(1) :]
    if match:
        return text
    imports = list(re.finditer(r"^import [^\n]*(?:\n(?!import)[^\n]*)*?from '[^']+'\n", text, re.M))
    at = imports[-1].end() if imports else 0
    return text[:at] + f"import {{ ownEnv }} from '{RUNTIME}'\n" + text[at:]


def main() -> None:
    for path, positions in sites(sys.argv[1]).items():
        with open(path, encoding="utf8") as source:
            lines = source.read().split("\n")
        for line, column in sorted(positions, reverse=True):
            row = lines[line - 1]
            start = column - 1
            if not row.startswith("process.env", start):
                print(f"skip {path}:{line}:{column}: {row.strip()}")
                continue
            lines[line - 1] = row[:start] + "ownEnv()" + row[start + len("process.env") :]
        text = add_import("\n".join(lines))
        with open(path, "w", encoding="utf8") as target:
            target.write(text)


if __name__ == "__main__":
    main()
