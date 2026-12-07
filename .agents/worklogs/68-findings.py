"""Lists oxlint findings from a JSON report: rule, file:line:col and message, less jsdoc and tests unless asked."""
import json, sys
report, mode = sys.argv[1], (sys.argv[2] if len(sys.argv) > 2 else 'src')
for x in json.load(open(report))['diagnostics']:
    code, f = x.get('code', 'none(unused-directive)'), x['filename']
    is_test = '.test.' in f or '/tests/' in f
    if mode == 'src' and ('jsdoc' in code or is_test): continue
    if mode == 'tests' and ('jsdoc' in code or not is_test): continue
    if mode == 'jsdoc' and 'jsdoc' not in code: continue
    span = x['labels'][0]['span'] if x.get('labels') else {'line': 0, 'column': 0}
    print(f"{code.split('(')[1].rstrip(')')} {f}:{span['line']}:{span['column']} {x['message'][:90]}")
