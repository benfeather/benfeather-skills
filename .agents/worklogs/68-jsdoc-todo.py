"""Lists the doc blocks oxlint's jsdoc rules flag: per block, its end line, text, signature and missing tags.

Usage: 68-jsdoc-todo.py REPORT.json [PATH-SUBSTRING]
Output, per block:  ## FILE:END_LINE  then the doc text, the signature, and `need: @param a, b; @returns`.
"""
import json, sys, collections, re

report = json.load(open(sys.argv[1]))['diagnostics']
want = sys.argv[2] if len(sys.argv) > 2 else ''
blocks = collections.defaultdict(lambda: {'params': [], 'returns': False})
sources = {}
for x in report:
    code = x.get('code', '')
    if 'jsdoc' not in code or want not in x['filename']:
        continue
    f = x['filename']
    src = sources.setdefault(f, open(f, 'rb').read())
    for label in (x['labels'] if 'param' in code else x['labels'][:1]):
        at = label['span']['offset']
        end = src.rfind(b'*/', 0, at)
        start = src.rfind(b'/**', 0, end)
        key = (f, end)
        if 'param' in code:
            name = src[at:at + label['span']['length']].decode()
            if name not in blocks[key]['params']:
                blocks[key]['params'].append(name)
        else:
            blocks[key]['returns'] = True
        blocks[key]['start'] = start
for (f, end), b in sorted(blocks.items()):
    src = sources[f]
    line = src.count(b'\n', 0, end) + 1
    doc = ' '.join(l.strip().lstrip('/*').strip() for l in src[b['start']:end].decode().splitlines()).strip()
    after = src[end + 2:end + 400].decode('utf-8', 'replace')
    sig = re.split(r'\{\n|=>\s*\n|=> \{', after, maxsplit=1)[0]
    sig = ' '.join(sig.split())[:260]
    need = []
    if b['params']:
        need.append('@param ' + ', '.join(b['params']))
    if b['returns']:
        need.append('@returns')
    print(f'## {f}:{line}\n{doc}\n  {sig}\n  need: {"; ".join(need)}')
