"""Orders a file's leading imports as the repository does: node builtins, then packages, then
relative paths, each group sorted by path and set off by a blank line. Side-effect imports keep
their place at the top of their group. A file whose import block holds comments is left alone.

Usage: python3 93-sort-imports.py FILE...
"""

import re
import sys

STATEMENT_END = re.compile(r"(from '[^']+'|^import '[^']+')$")


def block(lines: list[str]) -> tuple[int, int, list[str]]:
    """The import block's first and past-last line, and its statements."""
    start = 0
    while start < len(lines) and (lines[start].startswith(("#!", "//")) or not lines[start].strip()):
        start += 1
    statements: list[str] = []
    current: list[str] = []
    end = start
    for index in range(start, len(lines)):
        line = lines[index]
        if current or line.startswith("import "):
            current.append(line)
            if STATEMENT_END.search(line):
                statements.append("\n".join(current))
                current = []
                end = index + 1
        elif line.strip():
            break
    return start, end, statements


def group(statement: str) -> int:
    path = re.search(r"'([^']+)'$", statement)
    module = path[1] if path else ""
    if module.startswith("node:") or module == "bun":
        return 0
    return 2 if module.startswith(".") else 1


def key(statement: str) -> tuple[int, str]:
    path = re.search(r"'([^']+)'$", statement)
    module = path[1] if path else ""
    side_effect = statement.startswith("import '")
    return (0 if side_effect else 1, module)


def main() -> None:
    for path in sys.argv[1:]:
        with open(path, encoding="utf8") as source:
            text = source.read()
        lines = text.split("\n")
        start, end, statements = block(lines)
        if any(line.strip().startswith("//") for line in lines[start:end]) or not statements:
            if any(line.strip().startswith("//") for line in lines[start:end]):
                print("comments, left alone:", path)
            continue
        groups: list[list[str]] = [[], [], []]
        for statement in statements:
            groups[group(statement)].append(statement)
        ordered = ["\n".join(sorted(g, key=key)) for g in groups if g]
        new = lines[:start] + "\n\n".join(ordered).split("\n") + lines[end:]
        if new != lines:
            with open(path, "w", encoding="utf8") as target:
                target.write("\n".join(new))


if __name__ == "__main__":
    main()
