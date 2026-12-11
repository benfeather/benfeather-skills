"""Rewrite each `EXPR as TYPE` an oxlint report flags (typescript/no-unsafe-type-assertion) as
`SCHEMA.parse(EXPR)` when TYPE is a type literal this script can turn into zod; list the rest.
Usage: 93-as-to-zod.py LINT_REPORT [PATH_FILTER]. Objects become z.looseObject, so a parsed value
keeps every key the asserted one had."""
import re
import sys
from collections import defaultdict


class Unsupported(Exception):
    pass


class TypeParser:
    def __init__(self, text, pos):
        self.s, self.i = text, pos

    def ws(self):
        while self.i < len(self.s) and self.s[self.i] in " \t\n":
            self.i += 1

    def peek(self, token):
        self.ws()
        return self.s.startswith(token, self.i)

    def eat(self, token):
        if not self.peek(token):
            raise Unsupported(f"expected {token!r} at {self.s[self.i:self.i + 30]!r}")
        self.i += len(token)

    def type(self):
        self.ws()
        if self.peek("|"):
            self.eat("|")
        parts = [self.postfix()]
        while True:
            save = self.i
            self.ws()
            if self.s.startswith("||", self.i) or not self.s.startswith("|", self.i):
                self.i = save
                break
            self.i += 1
            parts.append(self.postfix())
        if self.peek("&") and not self.peek("&&"):
            raise Unsupported("intersection")
        return union(parts)

    def postfix(self):
        self.ws()
        if re.match(r"readonly\b", self.s[self.i:]):
            self.i += len("readonly")
            return self.postfix()
        base = self.primary()
        while self.s.startswith("[]", self.i):
            self.i += 2
            base = f"z.array({base})"
        return base

    def primary(self):
        self.ws()
        c = self.s[self.i]
        if c == "{":
            return self.literal()
        if c == "(":
            self.eat("(")
            t = self.type()
            self.eat(")")
            return t
        if c == "[":
            self.eat("[")
            items = []
            while not self.peek("]"):
                items.append(self.type())
                if self.peek(","):
                    self.eat(",")
            self.eat("]")
            return f"z.tuple([{', '.join(items)}])"
        if c in "'\"":
            m = re.match(r"'[^']*'|\"[^\"]*\"", self.s[self.i:])
            self.i += len(m[0])
            return f"z.literal({m[0]})"
        m = re.match(r"-?\d+(?:\.\d+)?", self.s[self.i:])
        if m:
            self.i += len(m[0])
            return f"z.literal({m[0]})"
        m = re.match(r"[A-Za-z_$][\w$]*", self.s[self.i:])
        if not m:
            raise Unsupported(f"type at {self.s[self.i:self.i + 30]!r}")
        name = m[0]
        self.i += len(name)
        simple = {
            "string": "z.string()", "number": "z.number()", "boolean": "z.boolean()",
            "unknown": "z.unknown()", "null": "z.null()", "undefined": "z.undefined()",
            "true": "z.literal(true)", "false": "z.literal(false)", "object": "z.looseObject({})",
        }
        if name in simple and not self.s.startswith("<", self.i):
            return simple[name]
        if name in ("Readonly", "Array", "ReadonlyArray", "Record") and self.s.startswith("<", self.i):
            self.eat("<")
            args = [self.type()]
            while self.peek(","):
                self.eat(",")
                args.append(self.type())
            self.eat(">")
            if name == "Readonly":
                return args[0]
            if name == "Record":
                return f"z.record({args[0]}, {args[1]})"
            return f"z.array({args[0]})"
        raise Unsupported(f"named type {name}")

    def literal(self):
        self.eat("{")
        fields = []
        while not self.peek("}"):
            self.ws()
            if re.match(r"readonly\s", self.s[self.i:]):
                self.i += len("readonly")
                self.ws()
            m = re.match(r"[A-Za-z_$][\w$]*|'[^']*'", self.s[self.i:])
            if not m:
                raise Unsupported(f"member at {self.s[self.i:self.i + 30]!r}")
            key = m[0]
            self.i += len(key)
            optional = False
            if self.peek("?"):
                self.eat("?")
                optional = True
            self.eat(":")
            value = self.type()
            if optional:
                value += ".optional()"
            fields.append(f"{key}: {value}")
            self.ws()
            if self.peek(";") or self.peek(","):
                self.i += 1
        self.eat("}")
        return f"z.looseObject({{ {', '.join(fields)} }})" if fields else "z.looseObject({})"


def union(parts):
    if len(parts) == 1:
        return parts[0]
    rest = [p for p in parts if p not in ("z.null()", "z.undefined()")]
    inner = rest[0] if len(rest) == 1 else f"z.union([{', '.join(rest)}])"
    if "z.null()" in parts:
        inner += ".nullable()"
    if "z.undefined()" in parts:
        inner += ".optional()"
    return inner


def expression_end(text, start):
    """The offset of the ` as ` that ends the expression starting at `start`, at its own depth."""
    depth, i, quote = 0, start, None
    while i < len(text):
        c = text[i]
        if quote:
            if c == "\\":
                i += 2
                continue
            if c == quote:
                quote = None
            elif quote == "`" and text.startswith("${", i):
                depth += 1
        elif c in "'\"`":
            quote = c
        elif c in "([{":
            depth += 1
        elif c in ")]}":
            if depth == 0:
                raise Unsupported("no as at this depth")
            depth -= 1
        elif depth == 0 and text.startswith(" as ", i) or (depth == 0 and text.startswith("\n", i) and re.match(r"\n\s*as ", text[i:])):
            return i
        i += 1
    raise Unsupported("no as")


def offset(text, line, column):
    lines = text.split("\n")
    return sum(len(l) + 1 for l in lines[: line - 1]) + column - 1


NAMED = {
    "ToolError": "instance(ToolError, {})",
    "Error": "instance(Error, {})",
    "Result": "resultShape.parse({})",
    "MergeData": "mergeData.parse({})",
    "Started": "started.parse({})",
}

flags = defaultdict(list)
pattern = re.compile(r"^(\S+?):(\d+):(\d+): error typescript\(no-unsafe-type-assertion\)")
for line in open(sys.argv[1]):
    m = pattern.match(line)
    if m and (len(sys.argv) < 3 or sys.argv[2] in m[1]):
        flags[m[1]].append((int(m[2]), int(m[3])))
for path, spots in flags.items():
    text = open(path).read()
    starts = sorted({offset(text, l, c) for l, c in spots}, reverse=True)
    changed = 0
    for start in starts:
        try:
            end = expression_end(text, start)
            as_at = text.index("as ", end)
            named = re.match(r"(ToolError|Error|Result|MergeData|Started)\b(?![<&\[.]|\s*[|&])", text[as_at + 3:])
            if named:
                expr = text[start:end]
                wrap = NAMED[named[1]].format(expr)
                text = text[:start] + wrap + text[as_at + 3 + len(named[0]):]
                changed += 1
                continue
            parser = TypeParser(text, as_at + 3)
            schema = parser.type()
            while text[parser.i - 1] in " \t\n":
                parser.i -= 1
            expr = text[start:end]
            text = text[:start] + f"{schema}.parse({expr})" + text[parser.i:]
            changed += 1
        except (Unsupported, IndexError, ValueError) as e:
            l = text[:start].count("\n") + 1
            print(f"skip {path}:{l}: {e}")
    if changed:
        open(path, "w").write(text)
    print(f"{path}: {changed} rewritten")
