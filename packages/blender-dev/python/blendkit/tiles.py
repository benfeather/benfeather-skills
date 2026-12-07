"""Pixel work for review sheets with numpy: load and save PNGs, fit images, tile them into one
canvas, and stamp small labels from a 3x5 bitmap font.
"""

import os

import bpy
import numpy as np

GAP = 2  # px of grey between tiles
# 3x5 glyphs: one digit per row, top first, its bits the row's pixels (4 = left).
FONT = dict(
    zip(
        "ABCDEFGHIKLMNOPQRSTUVWY3_ ",
        [
            "25755",
            "65656",
            "34443",
            "65556",
            "74647",
            "74644",
            "34553",
            "55755",
            "72227",
            "55655",
            "44447",
            "57755",
            "65555",
            "25552",
            "65644",
            "25563",
            "65655",
            "34216",
            "72222",
            "55557",
            "55552",
            "55775",
            "55222",
            "61216",
            "00007",
            "00000",
        ],
        strict=True,
    )
)


def load_pixels(path):
    """A PNG's pixels as an (h, w, 3) float array, top row first (values as stored, 0-1)."""
    image = bpy.data.images.load(path)
    try:
        w, h = image.size
        px = np.empty(w * h * image.channels, np.float32)
        image.pixels.foreach_get(px)
        px = px.reshape(h, w, image.channels)[::-1, :, :3]
        if image.channels < 3:
            px = np.repeat(px[..., :1], 3, axis=2)
    finally:
        bpy.data.images.remove(image)
    return px


def fit(px, width, height):
    """px resized (nearest texel) to fit within width x height, keeping its aspect."""
    h, w = px.shape[:2]
    k = min(width / w, height / h)
    nh, nw = max(1, int(h * k)), max(1, int(w * k))
    rows = (np.arange(nh) / k).astype(int).clip(0, h - 1)
    cols = (np.arange(nw) / k).astype(int).clip(0, w - 1)
    return px[rows][:, cols]


def label(tile, lines, scale=2):
    """Stamps lines of text (A-Z, 3, _ and space; others drawn blank) white on a dark box in
    tile's top-left corner, in place; returns tile."""
    lines = [s.upper() for s in lines]
    width = max(len(s) for s in lines) * 4 * scale + scale
    height = len(lines) * 6 * scale + scale
    tile[: min(height, tile.shape[0]), : min(width, tile.shape[1])] *= 0.25
    for row, text in enumerate(lines):
        for col, char in enumerate(text):
            glyph = np.array(
                [
                    [int(d) >> (2 - b) & 1 for b in range(3)]
                    for d in FONT.get(char, "00000")
                ]
            )
            mask = np.kron(glyph, np.ones((scale, scale))).astype(bool)
            y, x = scale + row * 6 * scale, scale + col * 4 * scale
            region = tile[y : y + mask.shape[0], x : x + mask.shape[1]]
            region[mask[: region.shape[0], : region.shape[1]]] = 1.0
    return tile


def compose(rows, width, gap=GAP):
    """Stacks rows (lists of (h, w, 3) arrays, top-down) into one canvas width wide, grey gaps."""
    height = sum(max(t.shape[0] for t in row) for row in rows) + gap * (len(rows) - 1)
    canvas = np.full((height, width, 3), 0.5, np.float32)
    y = 0
    for row in rows:
        x = 0
        for tile in row:
            h, w = tile.shape[:2]
            canvas[y : y + h, x : x + min(w, width - x)] = tile[:, : width - x]
            x += w + gap
        y += max(t.shape[0] for t in row) + gap
    return canvas


def save_canvas(canvas, path):
    """Writes a top-down (h, w, 3) 0-1 array to path as an 8-bit PNG."""
    h, w = canvas.shape[:2]
    rgba = np.ones((h, w, 4), np.float32)
    rgba[..., :3] = canvas[::-1]
    image = bpy.data.images.new("blendkit_sheet", w, h, alpha=False)
    try:
        image.pixels.foreach_set(rgba.ravel())
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        image.filepath_raw = os.path.abspath(path)
        image.file_format = "PNG"
        image.save()
    finally:
        bpy.data.images.remove(image)
