"""Defects the audit gates that a fix has to find: folded faces, a surface passing through itself,
black or blank patches in a base colour texture, and asymmetry about a mirror plane. Each finder
returns numbers and the worst world-space locations (metres), so a repair or a close-up render
(blender-cli sheet --focus) can go straight to them.
"""

import math

import numpy as np
from mathutils import Vector, geometry
from mathutils.bvhtree import BVHTree

from . import materials, measure, raster, scene, uv

FOLD_ANGLE = 150.0  # degrees between neighbouring face normals that make a fold
SELF_INTERSECTION_FACES = 100000  # self_intersections is skipped above this many faces
BLACK_LEVEL = (
    0.02  # a texel whose brightest channel (as stored) is under this is near-black
)
BLANK_ALPHA = 0.004  # a texel whose alpha is under this is blank (fully transparent)
TEXTURE_RES = 1024  # texture coverage is sampled on at most this many texels a side
SYMMETRY_SAMPLES = 200000  # symmetry checks at most this many vertices (evenly strided)
LOCATIONS = 5  # worst locations kept per finding
SPREAD = 0.05  # kept locations lie at least this share of the mesh's diagonal apart


def spread(candidates, diag, k=LOCATIONS):
    """The k highest-scoring of candidates [(score, Vector)] at least SPREAD * diag apart, so
    one defect's neighbours don't fill the list. Returns [(score, [x, y, z])], worst first,
    coordinates rounded to the millimetre."""
    gap = SPREAD * diag
    kept = []
    for score, point in sorted(candidates, key=lambda c: -c[0]):
        if all((point - p).length >= gap for _, p in kept):
            kept.append((score, point))
            if len(kept) == k:
                break
    return [(round(float(s), 4), [round(float(c), 3) for c in p]) for s, p in kept]


def fold_edges(bm, angle=FOLD_ANGLE):
    """The edges folds counts, as [(edge, bend in radians)], and how many sharp edges it
    excused (see folds)."""
    limit = math.radians(angle)
    found, excused = [], 0
    for edge in bm.edges:
        if len(edge.link_faces) != 2 or not edge.is_contiguous:
            continue
        a, b = edge.link_faces
        if a.normal.length < 0.5 or b.normal.length < 0.5:
            continue
        bend = a.normal.angle(b.normal)
        if bend <= limit:
            continue
        if not edge.smooth:
            excused += 1
            continue
        found.append((edge, bend))
    return found, excused


def folds(bm, angle=FOLD_ANGLE):
    """Edges of a welded world-space bmesh between two consistently wound faces whose normals
    differ by more than angle degrees: a face folded back onto its neighbour. Edges marked sharp
    are excused (an intended knife edge) and counted apart; flipped faces are inconsistent_normals'
    to find, and edges with other than two faces non_manifold's. Returns {count, max_deg,
    sharp_excused, locations [(degrees, [x, y, z])]}."""
    found, excused = fold_edges(bm, angle)
    worst = max((bend for _, bend in found), default=0.0)
    cands = [
        (math.degrees(bend), (edge.verts[0].co + edge.verts[1].co) / 2)
        for edge, bend in found
    ]
    return {
        "count": len(found),
        "max_deg": round(math.degrees(worst), 1),
        "sharp_excused": excused,
        "locations": spread(cands, measure.diagonal(bm)),
    }


def crossing_pairs(bm, islands):
    """The pairs of faces self_intersections counts, as [(face, face, a point where they
    cross)], and how many crossing pairs lie between islands (see self_intersections). islands
    is measure.islands(bm)."""
    bm.verts.index_update()
    bm.faces.index_update()
    bm.faces.ensure_lookup_table()
    island_of = {f.index: i for i, group in enumerate(islands) for f in group}
    tris, owner = [], []
    for loops in bm.calc_loop_triangles():
        tris.append([lp.vert.index for lp in loops])
        owner.append(loops[0].face.index)
    cos = [v.co.copy() for v in bm.verts]
    tree = BVHTree.FromPolygons(cos, tris, all_triangles=True)
    face_verts = [{v.index for v in f.verts} for f in bm.faces]
    seen, pairs, between = set(), [], 0
    for i, j in tree.overlap(tree):
        fi, fj = owner[i], owner[j]
        if fi == fj or face_verts[fi] & face_verts[fj]:
            continue
        key = (min(fi, fj), max(fi, fj))
        if key in seen:
            continue
        seen.add(key)
        if island_of[fi] != island_of[fj]:
            between += 1
            continue
        point = _crossing([cos[k] for k in tris[i]], [cos[k] for k in tris[j]])
        pairs.append((bm.faces[fi], bm.faces[fj], point))
    return pairs, between


def self_intersections(bm, islands, limit=SELF_INTERSECTION_FACES):
    """Pairs of faces of a welded world-space bmesh that cross each other and share no vertex.
    Only pairs within one edge-connected island count: separate parts pushed into each other are
    a common, harmless way to build, so they are counted apart (between_islands). islands is
    measure.islands(bm). Skipped (skipped True) over limit faces. Returns {pairs,
    between_islands, faces, skipped, locations [(pairs nearby, [x, y, z])]}."""
    out = {
        "pairs": 0,
        "between_islands": 0,
        "faces": len(bm.faces),
        "skipped": len(bm.faces) > limit,
        "locations": [],
    }
    if out["skipped"] or not bm.faces:
        return out
    pairs, out["between_islands"] = crossing_pairs(bm, islands)
    out["pairs"] = len(pairs)
    points = [point for _, _, point in pairs]
    gap = SPREAD * measure.diagonal(bm)
    near = [sum(1 for q in points if (q - p).length < gap) for p in points]
    out["locations"] = spread(
        list(zip(near, points, strict=True)), measure.diagonal(bm)
    )
    return out


def _crossing(a, b):
    """A point where triangles a and b (three Vectors each) cross: the mean of the points where
    one's edges pass through the other, or of their centres if none do (coplanar)."""
    hits = []
    for tri, other in ((a, b), (b, a)):
        for k in range(3):
            p, q = tri[k], tri[(k + 1) % 3]
            hit = geometry.intersect_ray_tri(*other, q - p, p, True)
            if hit is not None and (hit - p).length <= (q - p).length:
                hits.append(hit)
    if not hits:
        hits = [sum(a, Vector()) / 3, sum(b, Vector()) / 3]
    return sum(hits, Vector()) / len(hits)


def _base_colour_images(obj):
    """{material slot index: (image, alpha used)} for obj's materials whose Base Color is fed by
    an image with pixels; alpha used when the image node's Alpha output is linked (a cut-out,
    whose transparent texels are meant)."""
    out = {}
    for i, mat in enumerate(obj.data.materials):
        if mat is None or mat.node_tree is None:
            continue
        for tex, roles in materials.image_roles(mat):
            image = tex.image
            if (
                "Base Color" in roles
                and image is not None
                and image.size[0]
                and image.size[1]
            ):
                out[i] = (image, tex.outputs["Alpha"].is_linked)
                break
    return out


def _bad_texels(image, alpha_used, res):
    """Flat bool arrays over a res x res grid (bottom row first, like UVs) sampling image's
    nearest texels: (bad, black, blank). Black: brightest channel under BLACK_LEVEL. Blank:
    alpha under BLANK_ALPHA, unless alpha_used."""
    w, h = image.size
    channels = image.channels
    px = np.empty(w * h * channels, np.float32)
    image.pixels.foreach_get(px)
    px = px.reshape(h, w, channels)
    rows = ((np.arange(res) + 0.5) * h / res).astype(int).clip(0, h - 1)
    cols = ((np.arange(res) + 0.5) * w / res).astype(int).clip(0, w - 1)
    grid = px[rows][:, cols]
    black = grid[..., : min(3, channels)].max(axis=2) < BLACK_LEVEL
    blank = np.zeros_like(black)
    if channels == 4 and not alpha_used:
        blank = grid[..., 3] < BLANK_ALPHA
    return (black | blank).ravel(), black.ravel(), blank.ravel()


def texture_coverage(obj):
    """How much of obj's base colour textures, inside its UV islands, is near-black or blank:
    what an unbaked or failed bake leaves. Samples each base colour image on at most
    TEXTURE_RES texels a side, at the texel centres inside the active UV map's triangles.
    Returns {images, covered, bad, black, blank, locations [(bad texels, [x, y, z] of the
    triangle's centre)]}; images is empty when no material has a base colour image."""
    out = {
        "images": [],
        "covered": 0,
        "bad": 0,
        "black": 0,
        "blank": 0,
        "locations": [],
    }
    feeds = _base_colour_images(obj)
    if not feeds:
        return out
    out["images"] = sorted({image.name for image, _ in feeds.values()})
    with scene.evaluated(obj) as mesh:
        if not mesh.uv_layers:
            return out
        tris = np.clip(uv._uv_triangles(mesh), 0.0, 1.0)
        world = np.array(obj.matrix_world)
        cos = np.empty(len(mesh.vertices) * 3, np.float64)
        mesh.vertices.foreach_get("co", cos)
        cos = cos.reshape(-1, 3) @ world[:3, :3].T + world[:3, 3]
        verts = np.empty(len(mesh.loop_triangles) * 3, np.int64)
        mesh.loop_triangles.foreach_get("vertices", verts)
        verts = verts.reshape(-1, 3)
        slots = [
            mesh.polygons[t.polygon_index].material_index for t in mesh.loop_triangles
        ]
    grids, owners = {}, [np.empty(0, np.int64)]
    for slot in [slot for slot in dict.fromkeys(slots) if slot in feeds]:
        image, alpha_used = feeds[slot]
        res = min(TEXTURE_RES, max(image.size))
        if image.name not in grids:
            grids[image.name] = _bad_texels(image, alpha_used, res)
        bad, black, blank = grids[image.name]
        mine = np.nonzero(np.array(slots) == slot)[0]
        a, b, c = (tris[mine] * res).transpose(1, 0, 2)
        area = (
            (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1])
            - (c[:, 0] - a[:, 0]) * (b[:, 1] - a[:, 1])
        ) / 2
        real = np.abs(area) >= 1e-9
        mine = mine[real]
        for k, texels in raster.inside(tris[mine] * res, area[real], res):
            out["covered"] += len(texels)
            is_bad = bad[texels]
            if not is_bad.any():
                continue
            owners.append(mine[k[is_bad]])
            out["black"] += int(black[texels].sum())
            out["blank"] += int(blank[texels].sum())
    worst = np.bincount(np.concatenate(owners))
    out["bad"] = int(worst.sum())
    cands = [
        (int(worst[k]), Vector(cos[verts[k]].mean(axis=0)))
        for k in np.nonzero(worst)[0]
    ]
    out["locations"] = spread(
        cands, max(float(np.linalg.norm(cos.max(axis=0) - cos.min(axis=0))), 1e-9)
    )
    return out


def symmetry(objects, axis="x"):
    """How far objects (together) are from mirror-symmetric about the world plane axis = 0: for
    each vertex, the distance from its mirror image to the nearest point of the surface. At most
    SYMMETRY_SAMPLES vertices are checked, evenly strided. Returns {axis, verts, max_m, p95_m,
    locations [(distance m, [x, y, z] of the vertex whose mirror misses)]}."""
    k = "xyz".index(axis)
    bm = measure.combined(objects)
    try:
        tree = BVHTree.FromBMesh(bm)
        dists, cands = [], []
        for v in bm.verts[:][:: max(1, len(bm.verts) // SYMMETRY_SAMPLES)]:
            mirror = v.co.copy()
            mirror[k] = -mirror[k]
            found = tree.find_nearest(mirror)
            d = found[3] if found[0] is not None else math.inf
            dists.append(d)
            if d > 1e-6:
                cands.append((d, v.co.copy()))
        diag = measure.diagonal(bm)
    finally:
        bm.free()
    d = np.array(dists or [0.0])
    return {
        "axis": axis,
        "verts": len(dists),
        "max_m": round(float(d.max()), 4),
        "p95_m": round(float(np.percentile(d, 95)), 4),
        "locations": spread(cands, diag),
    }
