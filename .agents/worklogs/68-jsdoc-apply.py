"""Adds jsdoc tags to the doc blocks a spec names, the spec in 68-jsdoc-todo.py's keys.

Usage: 68-jsdoc-apply.py SPEC
SPEC: blocks of `## FILE:END_LINE` (the line of the block's `*/`) then its tag lines
(`@param name - text`, `@returns text`). A one-line block becomes a multi-line one.
"""
import re, sys, collections

entries = collections.defaultdict(list)
key = None
for raw in open(sys.argv[1]):
    line = raw.rstrip('\n')
    if line.startswith('## '):
        f, n = line[3:].rsplit(':', 1)
        key = (f, int(n))
        entries[key]
    elif line.strip():
        entries[key].append(line.strip())

by_file = collections.defaultdict(list)
for (f, n), tags in entries.items():
    by_file[f].append((n, tags))
for f, items in by_file.items():
    lines = open(f).read().split('\n')
    for n, tags in sorted(items, reverse=True):
        i = n - 1
        text = lines[i]
        if '*/' not in text:
            sys.exit(f'{f}:{n}: no */ here: {text!r}')
        if '/**' in text:  # one-line block
            base = re.match(r'\s*', text).group(0)
            body = text.strip()[3:-2].strip()
            new = [f'{base}/**', f'{base} * {body}'] + [f'{base} * {t}' for t in tags] + [f'{base} */']
            lines[i:i + 1] = new
            continue
        j = i
        while '/**' not in lines[j]:
            j -= 1
        base = re.match(r'\s*', lines[j]).group(0)
        before = text[:text.index('*/')].rstrip()
        out = [before] if before.strip() not in ('', '*') else []
        out += [f'{base} * {t}' for t in tags] + [f'{base} */']
        lines[i:i + 1] = out
    open(f, 'w').write('\n'.join(lines))
