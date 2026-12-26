#!/usr/bin/env python3
"""Checks what a run changed by the limits of our coding standards that the testbed's gate lacks.

Usage: standards.py limits | documented | names <document> <word>

The harness runs it as a check or a count, with EVALS_WORKTREE the run's result and EVALS_FIXTURE
the fixture. It reads the source files, tests apart, that differ from the start commit.

- `limits`: no GDScript function has over 60 lines, 4 parameters or 3 levels of nesting. The lint of
  the TypeScript half has these limits already.
- `documented`: each exported symbol, and each public member of a named class, has a doc comment.
- `names`: a document of the result holds the word, whatever its case.
"""

import json
import os
import re
import subprocess
import sys
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

MOST_LINES = 60
MOST_PARAMETERS = 4
DEEPEST = 3

FUNCTION = re.compile(r"(?:static )?func (\w+)\(")
PUBLIC = re.compile(
    r"(?:@\w+(?:\([^)]*\))? )*(?:static )?(?:func|var|const|signal|enum) ([a-zA-Z]\w*)"
)
EXPORTED = re.compile(r"export (?:async )?(?:function|const|class|interface|type|enum) (\w+)")
NESTS = re.compile(r"(?:if|elif|else|for|while|match)\b")


def changed(worktree: Path, commit: str) -> list[Path]:
    """The source files that differ from the start commit, new ones included."""
    listed = [
        subprocess.run(
            ["git", "-C", worktree, *args], check=True, capture_output=True, text=True
        ).stdout.splitlines()
        for args in (
            ("diff", "--name-only", "--diff-filter=d", commit),
            ("ls-files", "--others", "--exclude-standard"),
        )
    ]
    paths = {Path(name) for names in listed for name in names}
    return sorted(
        path
        for path in paths
        if path.suffix in (".gd", ".ts") and "tests" not in path.parts and ".test." not in path.name
    )


@dataclass(frozen=True)
class Function:
    """One top-level GDScript function, as the limits see it."""

    name: str
    parameters: int
    lines: int
    depth: int


def parameters(signature: str) -> int:
    """How many parameters stand between a signature's own parentheses."""
    inside = ""
    level = 0
    for character in signature[signature.index("(") :]:
        level += {"(": 1, "[": 1, "{": 1, ")": -1, "]": -1, "}": -1}.get(character, 0)
        if level == 0:
            break
        # A comma within a default value or a typed collection parts no parameters
        inside += character if character != "," or level == 1 else ""
    return len([each for each in inside[1:].split(",") if each.strip()])


def functions(text: str) -> Iterator[Function]:
    """The top-level functions of a script; its formatter has set the layout this relies on."""
    for part in re.split(r"^(?=(?:static )?func )", text, flags=re.MULTILINE)[1:]:
        named = FUNCTION.match(part)
        if named is None:
            continue
        code = [
            line
            for line in part.splitlines()[1:]
            if line.startswith("\t") and not line.lstrip().startswith("#")
        ]
        depths = [
            len(line) - len(line.lstrip("\t")) for line in code if NESTS.match(line.lstrip("\t"))
        ]
        yield Function(named[1], parameters(part), len(code) + 1, max(depths, default=0))


def over_the_limits(text: str) -> list[str]:
    """What each function that breaks a limit has too much of."""
    return [
        f"{each.name}: {found} {unit}, over {most}"
        for each in functions(text)
        for found, unit, most in (
            (each.lines, "lines", MOST_LINES),
            (each.parameters, "parameters", MOST_PARAMETERS),
            (each.depth, "levels", DEEPEST),
        )
        if found > most
    ]


def undocumented(path: Path, text: str) -> list[str]:
    """The exported or public symbols with no doc comment above them."""
    is_script = path.suffix == ".gd"
    if is_script and "class_name " not in text:
        return []
    lines = text.splitlines()
    bare: list[str] = []
    for above, line in zip(["", *lines], lines, strict=False):
        found = (PUBLIC if is_script else EXPORTED).match(line)
        if found and not (above.startswith("##") if is_script else above.rstrip().endswith("*/")):
            bare.append(found[1])
    has_class_doc = re.search(r"^extends .*\n##", text, flags=re.MULTILINE)
    if is_script and not has_class_doc:
        bare.append("the class")
    return bare


def main(arguments: list[str]) -> int:
    """Answers one question about the changed source; exit 0 is yes."""
    fixture, worktree = (
        Path(os.environ[name]).resolve() for name in ("EVALS_FIXTURE", "EVALS_WORKTREE")
    )
    commit = json.loads((fixture / "fixture.json").read_text())["commit"]
    if len(arguments) == 3 and arguments[0] == "names":
        document, word = arguments[1:]
        return 0 if word.lower() in (worktree / document).read_text().lower() else 1
    if arguments not in (["limits"], ["documented"]):
        print(__doc__, file=sys.stderr)
        return 2
    is_clean = True
    for path in changed(worktree, commit):
        text = (worktree / path).read_text()
        if arguments == ["documented"]:
            faults = undocumented(path, text)
        else:
            faults = over_the_limits(text) if path.suffix == ".gd" else []
        for fault in faults:
            is_clean = False
            print(f"{path}: {fault}")
    return 0 if is_clean else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
