"""blendkit.raster against the plain definition: one triangle at a time, a texel centre is covered
when it lies strictly on the inner side of all three edges. Needs numpy, not Blender.
"""

import importlib.util
import unittest
from pathlib import Path

import numpy as np

SOURCE = Path(__file__).parent.parent / "python/blendkit/raster.py"
RES = 64


def load():
    """raster.py by itself, as its package's other modules need Blender."""
    spec = importlib.util.spec_from_file_location("raster", SOURCE)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def areas(tris):
    """The signed area of each triangle."""
    (ax, ay), (bx, by), (cx, cy) = tris.transpose(1, 2, 0)
    return ((bx - ax) * (cy - ay) - (cx - ax) * (by - ay)) / 2


def covered(tri, area):
    """The texels whose centres lie strictly inside tri, row by row."""
    found = []
    for y in range(RES):
        for x in range(RES):
            weights = []
            for i in range(3):
                p, q = tri[(i + 1) % 3], tri[(i + 2) % 3]
                turn = (q[0] - p[0]) * (y + 0.5 - p[1]) - (q[1] - p[1]) * (
                    x + 0.5 - p[0]
                )
                weights.append(turn / (2 * area))
            if min(weights) > 1e-7:
                found.append(y * RES + x)
    return found


class RasterTest(unittest.TestCase):
    """Triangles of every size and facing, some touching the grid's edges or a texel's centre."""

    def setUp(self):
        rng = np.random.default_rng(199)
        near = rng.random((20, 1, 2)) * RES + rng.normal(0, 2, (20, 3, 2))
        wide = rng.random((10, 3, 2)) * RES
        centred = rng.integers(0, RES, (10, 3, 2)) + 0.5
        tris = np.clip(np.concatenate([near, wide, centred]), 0.0, RES)
        self.tris = tris[np.abs(areas(tris)) > 1e-9]
        self.raster = load()

    def pairs(self):
        """What inside yields, joined."""
        parts = list(self.raster.inside(self.tris, areas(self.tris), RES))
        return [
            (int(k), int(t)) for ks, ts in parts for k, t in zip(ks, ts, strict=True)
        ]

    def test_matches_one_at_a_time(self):
        """Every triangle covers its own texels, in order."""
        area = areas(self.tris)
        plain = [
            (k, t) for k, tri in enumerate(self.tris) for t in covered(tri, area[k])
        ]
        self.assertGreater(len(plain), 1000)
        self.assertEqual(self.pairs(), plain)

    def test_batches_change_nothing(self):
        """A batch smaller than some triangles gives what one batch of them all gives."""
        whole = self.pairs()
        self.raster.BATCH = 500
        self.assertEqual(self.pairs(), whole)

    def test_no_triangles(self):
        """No triangles cover nothing."""
        self.assertEqual(
            list(self.raster.inside(np.empty((0, 3, 2)), np.empty(0), RES)), []
        )


if __name__ == "__main__":
    unittest.main()
