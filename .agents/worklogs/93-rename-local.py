"""Renames identifier OLD to NEW from 1-based line LINE to the end of the function holding it
(the next line that is `}` or `)` at the function's indent), and in the @param tag of the doc
block just above when LINE starts the function. Object keys (`old:`) and member names (`.old`)
are left alone; a shorthand property `{ old }` becomes `{ old: new }`.

Usage: python3 93-rename-local.py FILE LINE OLD NEW
"""

import re
import sys

path, line, old, new = sys.argv[1], int(sys.argv[2]), sys.argv[3], sys.argv[4]
with open(path, encoding="utf8") as source:
    lines = source.read().split("\n")
start = line - 1
indent = len(lines[start]) - len(lines[start].lstrip())
# The enclosing function's start: walk up to the nearest line at a smaller-or-equal indent that
# opens a function, unless LINE itself does.
opens = re.compile(r"(function\b|=>|^\s*(async\s+)?\w+\s*\()")
head = start
while head > 0 and not opens.search(lines[head]):
    head -= 1
base = len(lines[head]) - len(lines[head].lstrip())
end = head + 1
while end < len(lines) and not re.match(r"^\s{%d}[})]" % base, lines[end]):
    end += 1
word = re.compile(r"(?<![\w$.])" + re.escape(old) + r"(?![\w$])(?!\s*:(?!:))")
shorthand = re.compile(r"([{,]\s*)" + re.escape(old) + r"(\s*[,}])")


def code_spans(text: str, state: list[str]) -> list[tuple[int, int]]:
    """The spans of `text` that are code, not string or comment; `state` carries the open
    template-literal nesting across lines."""
    spans, start, index = [], 0, 0
    def close(at: int) -> None:
        if at > start:
            spans.append((start, at))
    while index < len(text):
        char = text[index]
        top = state[-1] if state else "code"
        if top == "code" or top == "${":
            if text.startswith("//", index):
                close(index)
                return spans
            if char in "'\"`":
                close(index)
                state.append(char)
            elif char == "}" and top == "${":
                close(index)
                state.pop()
            elif char == "{" and top == "${":
                state.append("${")
            index += 1
            if state and state[-1] in "'\"`":
                start = len(text)
            continue
        if char == "\\":
            index += 2
            continue
        if top == "`" and text.startswith("${", index):
            state.append("${")
            index += 2
            start = index
            continue
        if char == top:
            state.pop()
            index += 1
            start = index
            continue
        index += 1
    if not state or state[-1] == "${":
        close(len(text))
    return spans


state: list[str] = []
for index in range(head, min(end + 1, len(lines))):
    text = lines[index]
    pieces, last = [], 0
    for a, b in code_spans(text, state):
        code = text[a:b]
        if index > head:
            code = shorthand.sub(lambda m: f"{m[1]}{old}: {new}{m[2]}", code)
        pieces.append(text[last:a] + word.sub(new, code))
        last = b
    pieces.append(text[last:])
    lines[index] = "".join(pieces)
# The @param tag above the function.
tag = head - 1
while tag >= 0 and lines[tag].strip().startswith(("*", "/**")) and not lines[tag].strip().startswith("/**"):
    lines[tag] = re.sub(r"(@param )" + re.escape(old) + r"\b", r"\g<1>" + new, lines[tag])
    tag -= 1
with open(path, "w", encoding="utf8") as target:
    target.write("\n".join(lines))
print(f"{path}: {old} -> {new} on lines {head + 1}-{end + 1}")
