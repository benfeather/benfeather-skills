import re, sys
line, files = sys.argv[1], sys.argv[2:]
path = re.search(r"from '([^']+)'", line).group(1)
for f in files:
    src = open(f).read().split('\n')
    # find relative import statements' start lines and their paths
    starts = []
    i = 0
    while i < len(src):
        if src[i].startswith('import '):
            j = i
            while "from '" not in src[j] and not re.match(r"import '", src[j]):
                j += 1
            m = re.search(r"from '([^']+)'", src[j])
            starts.append((i, j, m.group(1) if m else ''))
            i = j + 1
        else:
            i += 1
    same = [s for s in starts if s[2].startswith('.') == path.startswith('.')]
    after = [s for s in same if s[2] > path]
    if after:
        at = after[0][0]
    elif same:
        at = same[-1][1] + 1
    else:
        at = starts[-1][1] + 1
        src.insert(at, ''); at += 1
    src.insert(at, line)
    open(f, 'w').write('\n'.join(src))
