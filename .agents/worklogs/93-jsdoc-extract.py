"""Lists each doc block oxlint's jsdoc require-param and require-returns flag in godot-cli: its
file, the line its closing */ sits on, its text, the parameters it lacks a @param for (a
destructured one as root.property beside its root) and whether it lacks @returns.

Usage: python3 93-jsdoc-extract.py LINT_OUTPUT > worklist.json
"""

import json
import re
import sys
from collections import defaultdict

SITE = re.compile(r"^(packages/godot-cli/[^:]+):(\d+):(\d+): error jsdoc\(require-(param|returns)\)")
OPEN, CLOSE = "([{<", ")]}>"


def block_end(lines: list[str], line: int) -> int:
    """The 0-based index of the */ closing the doc block above 0-based line `line`."""
    for index in range(line, -1, -1):
        if lines[index].strip().endswith("*/"):
            return index
    raise ValueError("no doc block")


def split_top(text: str) -> list[str]:
    """`text` split at its top-level commas, brackets, strings and => arrows respected."""
    parts, depth, current, quote, index = [], 0, "", "", 0
    while index < len(text):
        char = text[index]
        if quote:
            current += char
            if char == "\\":
                current += text[index + 1]
                index += 1
            elif char == quote:
                quote = ""
        elif char in "'\"`":
            quote = char
            current += char
        elif char == "=" and text[index + 1 : index + 2] == ">":
            current += "=>"
            index += 1
        elif char in OPEN:
            depth += 1
            current += char
        elif char in CLOSE:
            depth -= 1
            current += char
        elif char == "," and depth == 0:
            parts.append(current.strip())
            current = ""
        else:
            current += char
        index += 1
    if current.strip():
        parts.append(current.strip())
    return parts


def parameter_list(text: str, at: int) -> str:
    """The text inside the parentheses around offset `at`."""
    depth = 0
    start = at
    while start > 0:
        start -= 1
        char = text[start]
        if char in ")]}":
            depth += 1
        elif char in "([{":
            if depth == 0 and char == "(":
                break
            if depth > 0:
                depth -= 1
    depth, end = 0, start
    while end < len(text):
        char = text[end]
        if char in "([{":
            depth += 1
        elif char in ")]}":
            depth -= 1
            if depth == 0:
                break
        end += 1
    return text[start + 1 : end]


def lower_first(name: str) -> str:
    return name[:1].lower() + name[1:]


def parameters(parameter_text: str) -> list[tuple[str, list[str], str]]:
    """Each parameter's name, its destructured properties and its type text."""
    found = []
    for index, part in enumerate(split_top(parameter_text)):
        part = re.sub(r"^(?:readonly |public |private |\.\.\.)", "", part)
        if part.startswith("{"):
            depth, end = 0, 0
            for end, char in enumerate(part):
                depth += char in "{[(" and 1 or 0
                depth -= char in "}])" and 1 or 0
                if depth == 0:
                    break
            pattern, rest = part[1:end], part[end + 1 :]
            props = []
            for entry in split_top(pattern):
                name = re.match(r"(?:\.\.\.)?(\w+)", entry)
                if name:
                    props.append(name[1])
            inner = re.sub(r"^\s*:\s*", "", rest)
            while re.match(r"(?:Readonly|Pick|Partial|Required)<", inner):
                inner = inner[inner.index("<") + 1 :]
            kind = re.match(r"([A-Z]\w*)", inner)
            root = lower_first(kind[1]) if kind else "options"
            found.append((root, props, rest.lstrip(": ").strip()))
        else:
            name = re.match(r"(\w+)", part)
            if name:
                found.append((name[1], [], part[len(name[1]) :].lstrip("?: ").strip()))
            else:
                found.append((f"arg{index}", [], part))
    return found


def main() -> None:
    flagged: dict[str, dict[int, dict]] = defaultdict(dict)
    with open(sys.argv[1], encoding="utf8") as lint:
        for raw in lint:
            match = SITE.match(raw)
            if not match:
                continue
            path, line, column, rule = match[1], int(match[2]), int(match[3]), match[4]
            with open(path, encoding="utf8") as source:
                text = source.read()
            lines = text.split("\n")
            end = block_end(lines, line - 1)
            entry = flagged[path].setdefault(end, {"params": False, "returns": False, "at": []})
            entry[rule if rule == "returns" else "params"] = True
            if rule == "param":
                entry["at"].append((line, column))
    worklist = []
    for path, blocks in sorted(flagged.items()):
        with open(path, encoding="utf8") as source:
            text = source.read()
        lines = text.split("\n")
        offsets = [0]
        for line in lines:
            offsets.append(offsets[-1] + len(line) + 1)
        for end, entry in sorted(blocks.items()):
            start = end
            while not lines[start].lstrip().startswith("/**"):
                start -= 1
            doc = "\n".join(lines[start : end + 1])
            documented = set(re.findall(r"@param (?:\{[^}]*\} )?([\w.]+)", doc))
            after = text[offsets[end + 1] :]
            signature = re.split(r"\)\s*(?::[^{=]*)?(?:\{|=>)", after, maxsplit=1)[0] + ")"
            missing = []
            every = []
            if entry["params"]:
                pline, pcol = entry["at"][0]
                listed = parameter_list(text, offsets[pline - 1] + pcol - 1)
                for name, props, kind in parameters(listed):
                    every.append(name)
                    every.extend(f"{name}.{prop}" for prop in props)
                    if name not in documented:
                        missing.append({"name": name, "type": kind})
                    for prop in props:
                        if f"{name}.{prop}" not in documented:
                            missing.append({"name": f"{name}.{prop}", "type": ""})
            returns_type = re.search(r"\)\s*:\s*([^{=]+?)\s*(?:\{|=>)", after[:2000])
            worklist.append(
                {
                    "file": path,
                    "end": end + 1,
                    "doc": doc,
                    "signature": " ".join(signature.split())[:300],
                    "params": missing,
                    "allParams": every,
                    "returns": entry["returns"],
                    "returnType": returns_type[1].strip() if returns_type else "",
                }
            )
    json.dump(worklist, sys.stdout, indent=1)


if __name__ == "__main__":
    main()
