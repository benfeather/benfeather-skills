"""Adds the @param and @returns tags 93-jsdoc-extract.py lists, in signature order, keeping each
tag a block already has. A description comes from 93-jsdoc-words.json when it names the parameter
(by `name` or `name:type`), else from the parameter's name; @returns from the block's summary when
that names what the function gives, else from its return type.

Usage: python3 93-jsdoc-apply.py WORKLIST [--dry]
"""

import json
import os
import re
import sys
import textwrap
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(HERE, "93-jsdoc-words.json"), encoding="utf8") as words_file:
    WORDS: dict[str, str] = json.load(words_file)

NOUN_START = re.compile(
    r"^(The|A|An|What|Whether|Each|Why|How|Where|Which|Who|When|One|Every|Its|This|[A-Z][\w-]*'s|`[^`]+`'s)\b"
)


def words_of(name: str) -> str:
    spaced = re.sub(r"(?<=[a-z0-9])(?=[A-Z])", " ", name).replace("_", " ")
    return spaced.lower()


def param_text(name: str, kind: str) -> str:
    leaf = name.split(".")[-1]
    simple = re.sub(r"\s*=.*$", "", kind).strip()
    for key in (f"{leaf}:{simple}", leaf):
        if key in WORDS:
            return WORDS[key]
    boolean = simple == "boolean" or re.match(r"=\s*(true|false)\b", kind.strip())
    if boolean:
        said = words_of(leaf)
        verb = re.match(r"(has|is|can|should|needs|was|wants) ", said)
        return f"Whether it {said}." if verb else f"Whether {said}."
    return f"The {words_of(leaf)}."


def summary_of(doc: str) -> str:
    body = []
    for line in doc.split("\n"):
        text = re.sub(r"^\s*/?\*+/?", "", line).strip()
        text = re.sub(r"\*/$", "", text).strip()
        if text.startswith("@"):
            break
        if text:
            body.append(text)
    return " ".join(body)


def first_clause(summary: str) -> str:
    out, tick = "", False
    for index, char in enumerate(summary):
        if char == "`":
            tick = not tick
        nxt = summary[index + 1 : index + 2]
        if not tick and (
            (char in ".;:" and nxt in (" ", ""))
            or (char == " " and summary[index + 1 : index + 3] in ("--", "— "))
            or (char == "(" and out.endswith(" "))
        ):
            break
        out += char
    out = out.rstrip(" ,")
    if len(out) > 110 and ", " in out[:110]:
        out = out[: out[:110].rindex(", ")]
    return out


def type_text(kind: str) -> str:
    kind = re.sub(r"^Promise<(.*)>$", r"\1", kind.strip())
    kind = re.sub(r"^Readonly<(.*)>$", r"\1", kind)
    if kind in ("boolean",):
        return "Whether it does."
    if kind in ("string",):
        return "The text."
    if kind in ("number",):
        return "The number."
    if kind.endswith("| null") or kind.endswith("| undefined"):
        inner = type_text(re.sub(r"\s*\|\s*(null|undefined)$", "", kind))
        return inner[:-1] + ", or none."
    if re.match(r"^(readonly )?[\w.]+\[\]$", kind):
        base = re.sub(r"^readonly |\[\]$", "", kind)
        return f"The {words_of(base.split('.')[-1])} list." if base not in ("string",) else "The texts."
    simple = re.match(r"^([A-Z]\w*)$", kind)
    if simple:
        return f"The {words_of(simple[1])}."
    return "What it gives."


def returns_text(entry: dict) -> str:
    summary = summary_of(entry["doc"])
    if NOUN_START.match(summary):
        clause = first_clause(summary)
        if clause:
            return clause + "."
    return type_text(entry["returnType"])


def wrapped(tag: str, indent: str) -> list[str]:
    lines = textwrap.wrap(tag, width=100 - len(indent) - 3, break_on_hyphens=False, break_long_words=False)
    return [f"{indent} * {lines[0]}"] + [f"{indent} *   {line}" for line in lines[1:]]


def apply(entry: dict, lines: list[str]) -> None:
    end = entry["end"] - 1
    start = end
    while not lines[start].lstrip().startswith("/**"):
        start -= 1
    indent = re.match(r"^\s*", lines[start])[0]
    if start == end:  # one-line /** text */
        text = re.sub(r"^\s*/\*\*\s*|\s*\*/\s*$", "", lines[start])
        lines[start : end + 1] = [f"{indent}/**", *wrapped(text, indent), f"{indent} */"]
        end = start + len(wrapped(text, indent)) + 1
    body = lines[start + 1 : end]
    # Tag groups: each tag line with its continuations.
    head, tags, current = [], [], None
    for line in body:
        text = re.sub(r"^\s*\*\s?", "", line)
        if text.startswith("@"):
            current = [line]
            tags.append(current)
        elif current is not None:
            current.append(line)
        else:
            head.append(line)
    def tag_name(group: list[str]) -> str:
        match = re.match(r"^\s*\*\s?@(\w+)(?:\s+(?:\{[^}]*\}\s*)?([\w.]+))?", group[0])
        return (match[1], match[2] or "") if match else ("", "")
    existing = {tag_name(g)[1]: g for g in tags if tag_name(g)[0] == "param"}
    others = [g for g in tags if tag_name(g)[0] != "param"]
    named = dict(existing)
    for p in entry["params"]:
        named[p["name"]] = wrapped(f"@param {p['name']} - {param_text(p['name'], p['type'])}", indent)
    order = entry["allParams"] + [n for n in named if n not in entry["allParams"]]
    params = [named[n] for n in order if n in named]
    returns_groups = [g for g in others if tag_name(g)[0] in ("returns", "return")]
    rest = [g for g in others if g not in returns_groups]
    if entry["returns"] and not returns_groups:
        returns_groups = [wrapped(f"@returns {returns_text(entry)}", indent)]
    new_body = head + [line for g in params for line in g] + [line for g in returns_groups for line in g] + [line for g in rest for line in g]
    lines[start + 1 : end] = new_body


def main() -> None:
    with open(sys.argv[1], encoding="utf8") as worklist:
        entries = json.load(worklist)
    by_file = defaultdict(list)
    for entry in entries:
        by_file[entry["file"]].append(entry)
    for path, file_entries in by_file.items():
        with open(path, encoding="utf8") as source:
            lines = source.read().split("\n")
        for entry in sorted(file_entries, key=lambda e: -e["end"]):
            apply(entry, lines)
        if "--dry" in sys.argv:
            continue
        with open(path, "w", encoding="utf8") as target:
            target.write("\n".join(lines))


if __name__ == "__main__":
    main()
