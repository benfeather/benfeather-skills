"""Prints a label for each seed packet: `python3 labels.py`."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent / "vendor"))

from mossglyph import centre, fit

HERE = Path(__file__).parent
WIDTH = 18

for packet in (HERE / "packets.txt").read_text().splitlines():
    print("-" * WIDTH)
    print("\n".join(centre(fit(packet, WIDTH), WIDTH)))
