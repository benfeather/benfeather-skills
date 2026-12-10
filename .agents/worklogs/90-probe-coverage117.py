import json, sys
d = json.load(open(sys.argv[1]))
f = next(v for k, v in d.items() if k.endswith('blender-cli/src/cli.ts'))
for k, r in f['statementMap'].items():
    if r['start']['line'] <= 117 <= r['end']['line'] or r['start']['line'] in (116, 117, 118):
        print('s', k, r['start'], r['end'], f['s'][k])
for k, b in f['branchMap'].items():
    if any(l.get("start",{}).get("line") in range(104, 119) for l in b['locations']):
        print('b', k, b['type'], [(l['start']['line'], l['start']['column']) for l in b['locations']], f['b'][k])
