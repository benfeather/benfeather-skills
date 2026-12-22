"""Triangles on a texel grid: which texel centres each covers, for many triangles at once."""

import numpy as np

# Texels weighed at once: few enough that a batch's arrays stay in the CPU's cache.
BATCH = 1 << 14


def inside(tris, areas, res):
    """The texel centres of a res x res grid strictly inside each of tris, an (n, 3, 2) array in
    pixels whose signed areas are areas. Yields (triangle, texel) index arrays, a batch at a time:
    in the triangles' order, each one's texels in the grid's (row by row, first row first)."""
    if not len(tris):
        return
    lo = np.clip(np.floor(tris.min(axis=1) - 0.5), 0, res - 1).astype(np.int64)
    hi = np.clip(np.ceil(tris.max(axis=1) - 0.5), 0, res - 1).astype(np.int64)
    wide = hi[:, 0] - lo[:, 0] + 1
    ends = np.cumsum(wide * (hi[:, 1] - lo[:, 1] + 1))
    first = 0
    while first < len(tris):
        done = ends[first - 1] if first else 0
        last = max(first + 1, int(np.searchsorted(ends, done + BATCH, side="right")))
        counts = np.diff(ends[first:last], prepend=done)
        part, twice = tris[first:last], 2 * areas[first:last]
        # Each texel's triangle, by its place in the batch
        at = np.repeat(np.arange(last - first), counts)
        nth = np.arange(len(at)) - (ends[first:last] - counts - done)[at]
        down, along = np.divmod(nth, wide[first:last][at])
        x, y = lo[first:last, 0][at] + along, lo[first:last, 1][at] + down
        # Strictly inside, so texels on an edge two triangles share count for neither.
        hit = np.ones(len(at), bool)
        for i in range(3):
            p, q = part[:, (i + 1) % 3], part[:, (i + 2) % 3]
            (px, py), (sx, sy) = p.T, (q - p).T
            turn = sx[at] * (y + 0.5 - py[at]) - sy[at] * (x + 0.5 - px[at])
            hit &= turn / twice[at] > 1e-7
        yield first + at[hit], y[hit] * res + x[hit]
        first = last
