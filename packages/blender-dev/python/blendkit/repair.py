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
"""

import bmesh
from mathutils import Vector

from . import measure

ORIENTS = ("source", "recalc", False)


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


def _fill_small_holes(bm, sides):
    """Fills boundary loops of at most sides edges; returns how many faces it made."""
    boundary = [e for e in bm.edges if e.is_boundary]
    if not boundary or sides < 3:
        return 0
    faces = bmesh.ops.holes_fill(bm, edges=boundary, sides=sides)["faces"]
    for face in faces:
        neighbours = [f for e in face.edges for f in e.link_faces if f != face]
        if neighbours:
            face.material_index = neighbours[0].material_index
            face.smooth = neighbours[0].smooth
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


def summary(report):
    """One line per non-zero count in a repair report, for printing."""
    keys = [k for k, v in report.items() if k not in ("object",) and v]
    return "%s: " % report["object"] + ", ".join("%s %s" % (k, report[k]) for k in keys)
