"""UVs: unwrap and pack with a margin in pixels; measure islands, texel density (px/m), overlap
and coverage outside 0-1.
"""

import math

import bmesh
import bpy
import numpy as np

from . import measure, scene


def margin_px(texture_size):
    """The padding, in pixels, a texture of this size needs between islands (Polycount's 8 px
    at 1K, 16 px at 2K), never under 2."""
    return max(2, texture_size // 128)


def unwrap(obj, texture_size=1024, margin=None, angle=66.0, fresh=True):
    """Smart-projects obj's UVs and packs them with margin pixels (margin_px by default) of
    padding at texture_size; fresh replaces existing UV maps with one "UVMap". Returns
    texel_density's summary."""
    margin = margin_px(texture_size) if margin is None else margin
    frac = margin / float(texture_size)
    mesh = obj.data
    if fresh:
        for layer in mesh.uv_layers[:]:
            mesh.uv_layers.remove(layer)
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    with scene.edit_mode(obj):
        scene.operator(
            bpy.ops.uv.smart_project,
            [obj],
            angle_limit=math.radians(angle),
            island_margin=frac,
            area_weight=0.0,
            margin_method="FRACTION",
            scale_to_bounds=False,
        )
        scene.operator(
            bpy.ops.uv.pack_islands,
            [obj],
            rotate=True,
            margin_method="FRACTION",
            margin=frac,
            scale=True,
        )
    stats = texel_density(obj, texture_size)
    if stats["uv_area"] <= 0.0:
        raise RuntimeError("%s: unwrapping left no UV area" % obj.name)
    return stats


def _islands(bm, uv):
    """bm's faces grouped into UV islands: faces joined across edges whose UVs match."""
    seen, out = set(), []
    for start in bm.faces:
        if start in seen:
            continue
        seen.add(start)
        group, stack = [], [start]
        while stack:
            face = stack.pop()
            group.append(face)
            for loop in face.loops:
                other = loop.link_loop_radial_next
                if other == loop or other.face in seen:
                    continue
                # Shared edge runs opposite ways in the two faces.
                if (loop[uv].uv - other.link_loop_next[uv].uv).length < 1e-5 and (
                    loop.link_loop_next[uv].uv - other[uv].uv
                ).length < 1e-5:
                    seen.add(other.face)
                    stack.append(other.face)
        out.append(group)
    return out


def _uv_area(face, uv):
    pts = [loop[uv].uv for loop in face.loops]
    return (
        abs(
            sum(
                pts[i].x * pts[i - 1].y - pts[i - 1].x * pts[i].y
                for i in range(len(pts))
            )
        )
        / 2
    )


def texel_density(obj, texture_size):
    """Per-island texel density of obj's active UV map at texture_size, in px/m (world scale).
    Returns {islands, uv_area, min, median, max, densities}; densities are per island."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.transform(obj.matrix_world)
    # Welded, so faces a glTF import split apart (flat shading, seams) join into their islands.
    measure.weld(bm)
    uv = bm.loops.layers.uv.active
    if uv is None:
        bm.free()
        return {
            "islands": 0,
            "uv_area": 0.0,
            "min": 0.0,
            "median": 0.0,
            "max": 0.0,
            "densities": [],
        }
    densities, total_uv = [], 0.0
    groups = _islands(bm, uv)
    for group in groups:
        area = sum(f.calc_area() for f in group)
        uv_area = sum(_uv_area(f, uv) for f in group)
        total_uv += uv_area
        if area > 1e-12 and uv_area > 0:
            densities.append(math.sqrt(uv_area / area) * texture_size)
    bm.free()
    d = sorted(densities) or [0.0]
    return {
        "islands": len(groups),
        "uv_area": total_uv,
        "min": d[0],
        "median": d[len(d) // 2],
        "max": d[-1],
        "densities": densities,
    }


def _uv_triangles(mesh):
    """The mesh's triangles as an (n, 3, 2) array of UVs from its active map."""
    mesh.calc_loop_triangles()
    loops = np.empty(len(mesh.loop_triangles) * 3, np.int64)
    mesh.loop_triangles.foreach_get("loops", loops)
    uvs = np.empty(len(mesh.loops) * 2, np.float64)
    mesh.uv_layers.active.data.foreach_get("uv", uvs)
    return uvs.reshape(-1, 2)[loops].reshape(-1, 3, 2)


def overlap(obj, res=512):
    """Measures obj's active UV map on a res x res grid: returns (overlap %, the share of
    covered texels that more than one triangle covers; outside %, the share of UV corners
    outside 0-1)."""
    with scene.evaluated(obj) as mesh:
        if not mesh.uv_layers:
            return 0.0, 0.0
        tris = _uv_triangles(mesh)
    corners = tris.reshape(-1, 2)
    out_of_range = np.any((corners < -1e-4) | (corners > 1 + 1e-4), axis=1)
    outside = float(out_of_range.mean() * 100.0) if len(corners) else 0.0
    tris = np.clip(tris, 0.0, 1.0)
    a, b, c = tris[:, 0], tris[:, 1], tris[:, 2]
    area = (
        (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1])
        - (c[:, 0] - a[:, 0]) * (b[:, 1] - a[:, 1])
    ) / 2
    covered = []
    for k in np.nonzero(np.abs(area) > 1e-12)[0]:
        covered.append(_raster(tris[k] * res, area[k] * res * res, res))
    if not covered:
        return 0.0, outside
    counts = np.bincount(np.concatenate(covered), minlength=res * res)
    hit = np.count_nonzero(counts)
    return float(np.count_nonzero(counts > 1) / hit * 100.0) if hit else 0.0, outside


def coverage(obj, size):
    """A bool (size, size) array, bottom row first like Image.pixels: True at texels whose
    centres lie inside a triangle of obj's active UV map."""
    with scene.evaluated(obj) as mesh:
        if not mesh.uv_layers:
            return np.zeros((size, size), bool)
        tris = np.clip(_uv_triangles(mesh), 0.0, 1.0) * size
    a, b, c = tris[:, 0], tris[:, 1], tris[:, 2]
    area = (
        (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1])
        - (c[:, 0] - a[:, 0]) * (b[:, 1] - a[:, 1])
    ) / 2
    hit = [_raster(tris[k], area[k], size) for k in np.nonzero(np.abs(area) > 1e-9)[0]]
    mask = np.zeros(size * size, bool)
    if hit:
        mask[np.concatenate(hit)] = True
    return mask.reshape(size, size)


def _raster(tri, area, res):
    """Flat indices of the res-grid texel centres strictly inside tri (pixel coordinates)."""
    lo = np.clip(np.floor(tri.min(axis=0) - 0.5), 0, res - 1).astype(int)
    hi = np.clip(np.ceil(tri.max(axis=0) - 0.5), 0, res - 1).astype(int)
    xs, ys = np.meshgrid(
        np.arange(lo[0], hi[0] + 1) + 0.5, np.arange(lo[1], hi[1] + 1) + 0.5
    )
    px, py = xs.ravel(), ys.ravel()
    weights = []
    for i in range(3):
        p, q = tri[(i + 1) % 3], tri[(i + 2) % 3]
        weights.append(
            ((q[0] - p[0]) * (py - p[1]) - (q[1] - p[1]) * (px - p[0])) / (2 * area)
        )
    # Strictly inside, so texels on an edge two triangles share count for neither.
    mask = (weights[0] > 1e-7) & (weights[1] > 1e-7) & (weights[2] > 1e-7)
    return (py[mask] - 0.5).astype(np.int64) * res + (px[mask] - 0.5).astype(np.int64)
