"""Repair a source mesh in place without changing its shape: weld, drop loose and degenerate
bits and crumbs, untangle edges with more than two faces, turn normals consistently outward,
fill only small holes and clear stale custom normals. Never smooths or remeshes.
"""

import bmesh

from . import measure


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


def repair(obj, weld=None, crumb=0.001, hole_sides=8, clear_custom_normals=True):
    """Repairs obj's mesh in place (see the module docstring) and returns a report of counts.

    weld is the merge distance (default 1e-5 of the diagonal); crumb drops islands under that
    fraction of the total area; holes of up to hole_sides edges are filled, larger ones left.
    """
    if obj.type != "MESH":
        raise TypeError("%s is a %s, not a mesh" % (obj.name, obj.type))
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
    report["flipped_faces"] = _recalc_normals(bm)
    report["filled_hole_faces"] = _fill_small_holes(bm, hole_sides)
    if report["filled_hole_faces"]:
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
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
