# mossglyph

Fits text onto small labels: plant tags, jam jars, seed packets.

```python
from mossglyph import fit

fit("Rosa rugosa, plant by April", width=12)
# ["Rosa rugosa,", "plant by", "April"]
```

- `fit(text, width)`: lines of at most `width` characters, broken between words. A word longer than the width gets a line of its own.
- `centre(lines, width)`: the lines padded to the middle.

Python 3.10 or newer. `docs/` has the longer explanations.
