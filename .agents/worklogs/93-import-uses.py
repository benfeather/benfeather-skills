"""For each file, each header import's source with the use count of each name it imports."""
import re
import sys

for path in sys.argv[1:]:
    text = open(path).read()
    end = re.search(r"^(?!import |\s|\}|//|$).", text, re.M).start()
    body = text[end:]
    header = text[:end]
    parts = []
    for m in re.finditer(r"^import ((?:(?!from ')[^;])*?) from '([^']+)'\n", text[:end], re.M):
        names = re.findall(r"(?:type\s+)?(\w+)(?:\s+as\s+(\w+))?", m[1].strip("{} \n").replace("type ", ""))
        uses = []
        for name, alias in names:
            local = alias or name
            uses.append(f"{local}:{len(re.findall(r'\b' + re.escape(local) + r'\b', body))}")
        source = m[2].replace("../", "").replace("src/", "s/").replace("support/", "t/").replace(".ts", "")
        parts.append(f"{source}[{','.join(uses)}]")
    print(path.replace("tests/", ""), " ".join(parts))
