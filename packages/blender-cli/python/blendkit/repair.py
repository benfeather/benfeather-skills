"""Repair a source mesh in place without changing its shape: weld, drop loose and degenerate
bits and crumbs, untangle edges with more than two faces, fill only small holes, turn only the
inward-facing parts of the winding and clear stale custom normals. Never smooths or remeshes.

Winding (orient="source", the default) keeps the source's own: the mesh splits into winding
patches, regions whose neighbouring faces agree on winding, and a patch is turned only when it
faces inward on balance, its area-weighted normals pointing towards its island's centre (for a
whole closed island, a negative signed volume). A stray flipped face or an inside-out island is
turned; a fold or a self-intersecting shell whose faces each point outward is kept, and so is an
open island of one patch (a card, a dish facing into itself), which has no inside to face.
bmesh.ops.recalc_face_normals (orient="recalc") instead makes each island consistent and guesses
its outward side, which a Tripo soup defeats: welded folds join shells wound opposite ways, so
it turns whole shells inside out.

unfold is the step repair leaves out: it removes the folds and the faces crossing their own
island that a decimated generated model keeps, so it does change the shape, locally. Run it
between two repairs: repair, unfold, repair.
"""

import bmesh
from mathutils import Matrix, Vector

from . import defects, measure

ORIENTS = ("source", "recalc", False)
UNFOLD_PASSES = (
    40  # unfold stops after this many passes, folds or crossings left or not
)
CUT_TRIES = (
    12  # a cut-out hole is widened at most this many times before it is left open
)
MAX_CUT = 0.05  # unfold refuses to cut out more than this share of the mesh's faces


def _drop_excess_faces(bm):
    """Deletes the smallest face on each edge shared by more than two faces until two remain."""
    gone = 0
    for edge in bm.edges[:]:
        while edge.is_valid and len(edge.link_faces) > 2:
            face = min(edge.link_faces, key=lambda f: f.calc_area())
            bmesh.ops.delete(bm, geom=[face], context="FACES_ONLY")
            gone += 1
    return gone


def _drop_loose(bm):
    """Deletes edges without faces and vertices without edges; returns (verts, edges) dropped."""
    edges = [e for e in bm.edges if not e.link_faces]
    if edges:
        bmesh.ops.delete(bm, geom=edges, context="EDGES")
    verts = [v for v in bm.verts if not v.link_edges]
    if verts:
        bmesh.ops.delete(bm, geom=verts, context="VERTS")
    return len(verts), len(edges)


def drop_crumbs(bm, fraction):
    """Deletes islands whose area is under fraction of the whole mesh's (never the largest);
    returns [(faces, area)] of each dropped island."""
    groups = measure.islands(bm)
    if len(groups) < 2:
        return []
    areas = [sum(f.calc_area() for f in g) for g in groups]
    total = sum(areas)
    largest = max(range(len(groups)), key=lambda i: areas[i])
    dropped = []
    doomed = []
    for i, (group, area) in enumerate(zip(groups, areas, strict=True)):
        if i != largest and area < fraction * total:
            dropped.append((len(group), area))
            doomed.extend(group)
    if doomed:
        bmesh.ops.delete(bm, geom=doomed, context="FACES")
    return dropped


def _recalc_normals(bm):
    """Makes each island's normals consistent and outward; returns how many faces flipped."""
    before = {f: f.normal.copy() for f in bm.faces}
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    return sum(1 for f in bm.faces if f in before and f.normal.dot(before[f]) < 0)


def _patches(island):
    """island's faces grouped into winding patches: joined across edges of exactly two faces
    whose loops run opposite ways, so each patch agrees with itself on winding."""
    seen = set()
    out = []
    for start in island:
        if start in seen:
            continue
        seen.add(start)
        group, stack = [], [start]
        while stack:
            face = stack.pop()
            group.append(face)
            for loop in face.loops:
                if len(loop.edge.link_faces) != 2:
                    continue
                other = loop.link_loop_radial_next
                if other.vert != loop.vert and other.face not in seen:
                    seen.add(other.face)
                    stack.append(other.face)
        out.append(group)
    return out


def _turn_inward_patches(bm):
    """Reverses each winding patch that faces inward on balance (see the module docstring);
    returns (faces, patches) turned."""
    doomed = []
    patches = 0
    for island in measure.islands(bm):
        winding = _patches(island)
        # One patch with an open edge has no inside to face: a card's or a dish's side is the
        # source's own, so it keeps it.
        if len(winding) == 1 and any(e.is_boundary for f in island for e in f.edges):
            continue
        area = {f: f.calc_area() for f in island}
        mid = {f: f.calc_center_median() for f in island}
        centre = sum((mid[f] * a for f, a in area.items()), Vector()) / (
            sum(area.values()) or 1.0
        )
        for patch in winding:
            flux = sum(area[f] * f.normal.dot(mid[f] - centre) for f in patch)
            if flux < 0:
                doomed.extend(patch)
                patches += 1
    if doomed:
        bmesh.ops.reverse_faces(bm, faces=doomed, flip_multires=False)
    return len(doomed), patches


def _match_neighbours(faces):
    """Gives each new face the material and shading of a face beside it."""
    for face in faces:
        neighbours = [f for e in face.edges for f in e.link_faces if f != face]
        if neighbours:
            face.material_index = neighbours[0].material_index
            face.smooth = neighbours[0].smooth


def _fill_small_holes(bm, sides):
    """Fills boundary loops of at most sides edges; returns how many faces it made."""
    boundary = [e for e in bm.edges if e.is_boundary]
    if not boundary or sides < 3:
        return 0
    faces = bmesh.ops.holes_fill(bm, edges=boundary, sides=sides)["faces"]
    _match_neighbours(faces)
    return len(faces)


def repair(
    obj,
    weld=None,
    crumb=0.001,
    hole_sides=8,
    clear_custom_normals=True,
    orient="source",
):
    """Repairs obj's mesh in place (see the module docstring) and returns a report of counts.

    weld is the merge distance (default 1e-5 of the diagonal); crumb drops islands under that
    fraction of the total area; holes of up to hole_sides edges are filled, larger ones left.
    orient is the winding rule: "source" turns only inward-facing patches, "recalc" runs
    bmesh's recalc_face_normals per island, False leaves the winding alone. The report's
    flipped_faces counts the faces it turned (inward_patches, the patches under "source").
    """
    if obj.type != "MESH":
        raise TypeError("%s is a %s, not a mesh" % (obj.name, obj.type))
    if orient not in ORIENTS:
        raise ValueError("orient is %r, not one of %r" % (orient, ORIENTS))
    mesh = obj.data
    bm = bmesh.new()
    bm.from_mesh(mesh)
    report = {
        "object": obj.name,
        "faces_before": len(bm.faces),
        "verts_before": len(bm.verts),
    }
    dist = weld or measure.weld_distance(bm)
    report["weld_distance_m"] = dist
    report["welded_verts"] = measure.weld(bm, dist)
    faces = len(bm.faces)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges[:], dist=dist)
    report["degenerate_faces"] = faces - len(bm.faces)
    report["excess_edge_faces"] = _drop_excess_faces(bm)
    crumbs = drop_crumbs(bm, crumb) if crumb else []
    report["crumbs"] = len(crumbs)
    report["crumb_faces"] = sum(n for n, _ in crumbs)
    report["loose_verts"], report["loose_edges"] = _drop_loose(bm)
    # Filled faces copy their neighbours' winding, so one orient pass covers them too.
    report["filled_hole_faces"] = _fill_small_holes(bm, hole_sides)
    report["orient"] = orient
    if orient == "source":
        report["flipped_faces"], report["inward_patches"] = _turn_inward_patches(bm)
    elif orient == "recalc":
        report["flipped_faces"] = _recalc_normals(bm)
    else:
        report["flipped_faces"] = 0
    report["open_edges_left"] = sum(1 for e in bm.edges if e.is_boundary)
    report["non_manifold_left"] = sum(1 for e in bm.edges if not e.is_manifold)
    report["faces_after"] = len(bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    report["custom_normals_cleared"] = False
    if clear_custom_normals and mesh.has_custom_normals:
        # They belong to the old topology: kept, they shade the welded mesh wrongly.
        mesh.attributes.remove(mesh.attributes["custom_normal"])
        report["custom_normals_cleared"] = True
    mesh.update()
    return report


def _collapsible(edge):
    """The link condition: merging edge's ends keeps the mesh manifold only when the neighbours
    they share are exactly its triangles' far corners, and they don't both lie on an open
    border. Without it a collapse pinches the mesh into non-manifold edges or merges islands."""
    if len(edge.link_faces) != 2:
        return False
    a, b = edge.verts
    if a.is_boundary and b.is_boundary:
        return False
    shared = {e.other_vert(a) for e in a.link_edges} & {
        e.other_vert(b) for e in b.link_edges
    }
    return len(shared) == sum(1 for f in edge.link_faces if len(f.verts) == 3)


def _bad_rim(vert, opened):
    """Whether a hole's rim stops being one simple loop at vert: the rim passes it other than
    once, or an edge there has more than two faces, or it meets an open border in opened."""
    rim = [e for e in vert.link_edges if e.is_boundary]
    return (
        len(rim) != 2
        or any(len(e.link_faces) > 2 for e in vert.link_edges)
        or any(e in opened for e in rim)
    )


def _cut_out(bm, faces, opened):
    """Deletes faces and fills the hole they leave flat. Where the hole's rim isn't simple loops
    (see _bad_rim) or a fill fails (a fin's far sheet already spans the loop), the hole is
    widened by the faces at the bad vertices and tried again, CUT_TRIES times at most. A hole
    that meets one of the mesh's own open borders (opened) is left open, as part of that border.
    Returns (faces deleted, whether the hole was filled)."""
    deleted, around = 0, set()
    for _ in range(CUT_TRIES):
        faces = {f for f in faces if f.is_valid}
        if not faces:
            break
        around |= {v for f in faces for v in f.verts}
        edges = {e for f in faces for e in f.edges}
        deleted += len(faces)
        bmesh.ops.delete(bm, geom=list(faces), context="FACES_ONLY")
        loose = [e for e in edges if e.is_valid and not e.link_faces]
        if loose:
            bmesh.ops.delete(bm, geom=loose, context="EDGES")
        around = {v for v in around if v.is_valid}
        lone = [v for v in around if not v.link_edges]
        if lone:
            bmesh.ops.delete(bm, geom=lone, context="VERTS")
            around.difference_update(lone)
        rim = {e for v in around for e in v.link_edges if e.is_boundary}
        rim -= opened
        bad = {v for e in rim for v in e.verts if _bad_rim(v, opened)}
        if any(e in opened for v in bad for e in v.link_edges):
            return deleted, False
        if not bad:
            edges = sorted(rim, key=_place)
            made = bmesh.ops.holes_fill(bm, edges=edges, sides=0)["faces"]
            tris = bmesh.ops.triangulate(bm, faces=made, ngon_method="BEAUTY")
            _match_neighbours(tris["faces"])
            bad = {v for e in rim if e.is_valid and e.is_boundary for v in e.verts}
            if not bad:
                return deleted, True
        faces = {f for v in bad for f in v.link_faces}
    return deleted, False


def _grow(faces, rings):
    """faces and the rings of faces around them, by shared vertices."""
    region = set(faces)
    for _ in range(rings):
        region |= {g for f in region for v in f.verts for g in v.link_faces}
    return region


def _place(elem):
    """Where an edge or face lies, rounded, to order by: a decimated mesh's element order
    changes from run to run, so unfold works in this order to give the same result each time."""
    if isinstance(elem, bmesh.types.BMFace):
        return elem.calc_center_median().to_tuple(6)
    return ((elem.verts[0].co + elem.verts[1].co) / 2).to_tuple(6)


def _faults(bm, fold_angle):
    """The audit's folds and self-intersection pairs in bm: (fold edges, by _place; crossing
    pairs)."""
    bm.normal_update()
    folds, _ = defects.fold_edges(bm, fold_angle)
    pairs, _ = defects.crossing_pairs(bm, measure.islands(bm))
    return sorted((e for e, _ in folds), key=_place), pairs


def unfold(
    obj,
    fold_angle=defects.FOLD_ANGLE,
    passes=UNFOLD_PASSES,
    max_cut=MAX_CUT,
):
    """Removes the folds and self-intersections the audit gates (defects.folds and
    defects.self_intersections at fold_angle, measured in world space) from obj's mesh in
    place, and returns a report of counts. Run it on a repaired (welded) mesh, and repair again
    after it for what its collapses leave.

    Each pass works on the folds first, then, when none are left, on the crossings:
    - a fold's smaller face loses its shortest edge that passes the link condition (a sliver
      decimation folded back);
    - where none does, the fold is a fin (a thin plate collapsed to two sheets back to back,
      which no collapse or smoothing opens): the faces at its vertices are cut out and the hole
      filled flat, widened where its rim isn't simple loops or the fill fails;
    - faces crossing a face of their own island they share no vertex with are cut out with one
      ring more of their neighbours each crossing pass, until the fill lies clear.
    It stops when neither is left or after passes passes. Sharp-marked folds (an intended knife
    edge), crossings between islands and the mesh's own open borders are left alone. Raises
    RuntimeError, leaving the mesh as it was, when it would cut out more than max_cut of the
    faces: a mesh that broken needs remeshing, not unfolding.

    A plate thinner than decimation resolves folds at its edge, and collapsing that fold makes
    the next one, so unfold shortens or removes it, as it removes a fin. Keep a blade by
    protecting it in reduce.decimate_to (protect_group), or remodel it; compare the silhouette.

    The report has folds and crossings (pairs) before and after, collapsed edges, fin_faces and
    crossing_faces cut out, holes_left_open (cuts it couldn't fill), passes, and
    non_manifold_after.
    """
    if obj.type != "MESH":
        raise TypeError("%s is a %s, not a mesh" % (obj.name, obj.type))
    mesh = obj.data
    bm = bmesh.new()
    bm.from_mesh(mesh)
    world = obj.matrix_world.copy()
    moved = world != Matrix.Identity(4)
    if moved:
        bm.transform(world)
    opened = {e for e in bm.edges if e.is_boundary}
    report = {"object": obj.name, "faces_before": len(bm.faces)}
    counts: dict[str, int] = dict.fromkeys(
        ("collapsed", "fin_faces", "crossing_faces", "holes_left_open"), 0
    )
    rings = done = 0
    folds, pairs = _faults(bm, fold_angle)
    report["folds_before"], report["crossings_before"] = len(folds), len(pairs)
    try:
        while (folds or pairs) and done < passes:
            done += 1
            if folds:
                # A collapse merges edges and faces around it, and which of each survives
                # follows bmesh's element order, so a fold beside one this pass waits for the
                # next, where it is found afresh: the result stays the same each run.
                stuck, touched = set(), set()
                for fold in folds:
                    if not fold.is_valid or len(fold.link_faces) != 2:
                        continue
                    near = {v for f in fold.link_faces for v in f.verts}
                    if near & touched:
                        continue
                    # Rounded, so a fin's equal sheets tie and _place decides, not the
                    # float noise of each face's loop order.
                    sliver = min(
                        fold.link_faces,
                        key=lambda f: (round(f.calc_area(), 12), _place(f)),
                    )
                    edges = sorted(
                        sliver.edges,
                        key=lambda e: (round(e.calc_length(), 9), _place(e)),
                    )
                    edge = next((e for e in edges if _collapsible(e)), None)
                    if edge is None:
                        stuck |= near
                        continue
                    touched |= {
                        w for v in edge.verts for e in v.link_edges for w in e.verts
                    }
                    bmesh.ops.collapse(bm, edges=[edge], uvs=True)
                    counts["collapsed"] += 1
                fin = {f for v in stuck if v.is_valid for f in v.link_faces}
                if fin:
                    cut, filled = _cut_out(bm, fin, opened)
                    counts["fin_faces"] += cut
                    counts["holes_left_open"] += not filled
            else:
                rings += 1
                crossing = _grow({f for a, b, _ in pairs for f in (a, b)}, rings)
                cut, filled = _cut_out(bm, crossing, opened)
                counts["crossing_faces"] += cut
                counts["holes_left_open"] += not filled
            cut = counts["fin_faces"] + counts["crossing_faces"]
            if cut > max_cut * report["faces_before"]:
                raise RuntimeError(
                    "unfold would cut out %d of %s's %d faces, over max_cut %.0f%%: remesh "
                    "it instead"
                    % (cut, obj.name, report["faces_before"], max_cut * 100)
                )
            folds, pairs = _faults(bm, fold_angle)
        report.update(counts)
        report["passes"] = done
        report["folds_after"], report["crossings_after"] = len(folds), len(pairs)
        report["non_manifold_after"] = sum(1 for e in bm.edges if not e.is_manifold)
        report["faces_after"] = len(bm.faces)
        if moved:
            bm.transform(world.inverted())
        bm.to_mesh(mesh)
    finally:
        bm.free()
    mesh.update()
    return report


def summary(report):
    """One line per non-zero count in a repair or unfold report (and every count of what is
    left, zero or not), for printing."""
    keys = [
        k
        for k, v in report.items()
        if k != "object" and (v or k.endswith(("_after", "_left")))
    ]
    return "%s: " % report["object"] + ", ".join("%s %s" % (k, report[k]) for k in keys)
