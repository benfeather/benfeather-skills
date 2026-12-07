# Usage: suppress.py RULE REASON FILE:LINE...  inserts a disable-next-line above each line.
import sys, collections
rule, reason, sites = sys.argv[1], sys.argv[2], sys.argv[3:]
by = collections.defaultdict(list)
for s in sites:
    f, l = s.rsplit(':', 1); by[f].append(int(l))
for f, lines in by.items():
    src = open(f).read().split('\n')
    for l in sorted(set(lines), reverse=True):
        target = src[l - 1]
        indent = target[:len(target) - len(target.lstrip())]
        src.insert(l - 1, f'{indent}// oxlint-disable-next-line {rule} -- {reason}')
    open(f, 'w').write('\n'.join(src))
