"""Make a lighter mesh: a stepped Collapse decimation that can protect thin tips, or a voxel
remesh then QuadriFlow for clean quads, with a fallback chain that restores the original before
each retry. Neither smooths: detail comes back by baking from the untouched source.
"""

import math

import bmesh
import bpy
import numpy as np
from mathutils import Matrix

from . import order, scene

# Blender's QuadriFlow rejects an edge whose ends are within this on every axis (object space).
QUADRIFLOW_TOL = 1e-4


def decimate_to(
    obj, target_tris, protect_group=None, protect_factor=10.0, max_steps=12
):
    """Collapses obj to at most target_tris triangles, at most halving per step so the
    silhouette survives; vertices in protect_group (thin tips) collapse last. The collapse numbers
    its result by its input's numbering, which upstream steps can vary by process (bmesh's
    extrude numbers by pointer), so the result is renumbered by position (order.by_position)
    and a rerun exports the same bytes. Returns a report."""
    if protect_group and protect_group not in obj.vertex_groups:
        raise KeyError("%s has no vertex group %r" % (obj.name, protect_group))
    counts = [scene.triangles(obj, evaluated_mesh=False)]
    for _ in range(max_steps):
        now = counts[-1]
        if now <= target_tris:
            break
        step = max(target_tris, now // 2)
        mod = obj.modifiers.new("blendkit_decimate", "DECIMATE")
        mod.decimate_type = "COLLAPSE"
        mod.ratio = max(step / now * 0.98, 1e-4)
        mod.use_collapse_triangulate = True
        if protect_group:
            mod.vertex_group = protect_group
            mod.invert_vertex_group = True
            mod.vertex_group_factor = protect_factor
        _apply_only(obj, mod)
        counts.append(scene.triangles(obj, evaluated_mesh=False))
        if counts[-1] >= now:
            break
    order.by_position(obj.data)
    return {
        "method": "decimate",
        "steps": counts,
        "triangles": counts[-1],
        "reached": counts[-1] <= target_tris,
    }


def _apply_only(obj, mod):
    """Applies just mod: the other modifiers are switched off while it is evaluated."""
    others = [(m, m.show_viewport) for m in obj.modifiers if m != mod]
    for m, _ in others:
        m.show_viewport = False
    try:
        bpy.context.view_layer.update()
        depsgraph = bpy.context.evaluated_depsgraph_get()
        mesh = bpy.data.meshes.new_from_object(
            obj.evaluated_get(depsgraph),
            preserve_all_data_layers=True,
            depsgraph=depsgraph,
        )
    finally:
        for m, shown in others:
            m.show_viewport = shown
    old = obj.data
    obj.modifiers.remove(mod)
    obj.data = mesh
    mesh.name = old.name
    if old.users == 0:
        bpy.data.meshes.remove(old)


def _restore(obj, original):
    """Gives obj a fresh copy of original, its mesh before reduction."""
    spent = obj.data
    obj.data = original.copy()
    obj.data.name = spent.name
    if spent.users == 0:
        bpy.data.meshes.remove(spent)


def voxel_size(obj, target_faces):
    """A voxel size giving a remesh about 8x denser than target_faces quads (MeshPrep's rule),
    from obj's bounding-box diagonal."""
    co = [v.co for v in obj.data.vertices]
    if not co:
        raise ValueError("%s has no vertices" % obj.name)
    lo = [min(c[k] for c in co) for k in range(3)]
    hi = [max(c[k] for c in co) for k in range(3)]
    diag = max(math.dist(lo, hi), 1e-6)
    dense = target_faces * 2 * 4
    return 0.9 * diag / math.sqrt(2 * dense)


def quadriflow_problems(mesh):
    """Why Blender's QuadriFlow would reject mesh, by its own preflight: edges with more than
    two faces, edges two faces run the same way (normals flip there), and short edges, whose
    ends lie within QUADRIFLOW_TOL on every axis. bmesh's manifold tests don't see short edges,
    and voxel remeshes make a few. Returns {problem: count} for those found."""
    co = np.empty(len(mesh.vertices) * 3, np.float32)
    mesh.vertices.foreach_get("co", co)
    ends = np.empty(len(mesh.edges) * 2, np.int64)
    mesh.edges.foreach_get("vertices", ends)
    co, ends = co.reshape(-1, 3), ends.reshape(-1, 2)
    corner_vert = np.empty(len(mesh.loops), np.int64)
    corner_edge = np.empty(len(mesh.loops), np.int64)
    mesh.loops.foreach_get("vertex_index", corner_vert)
    mesh.loops.foreach_get("edge_index", corner_edge)
    _, runs = np.unique(corner_edge * max(len(co), 1) + corner_vert, return_counts=True)
    found = {
        "edges with more than two faces": int(
            np.sum(np.bincount(corner_edge, minlength=len(ends)) > 2)
        ),
        "edges two faces run the same way": int(np.sum(runs > 1)),
        "short edges": int(
            np.sum(
                np.all(
                    np.abs(co[ends[:, 0]] - co[ends[:, 1]]) <= QUADRIFLOW_TOL, axis=1
                )
            )
        ),
    }
    return {k: v for k, v in found.items() if v}


def _collapse_short(mesh):
    """Collapses mesh's edges short enough for QuadriFlow to reject (see quadriflow_problems)."""
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges[:], dist=QUADRIFLOW_TOL * 2)
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()


def remesh_quads(obj, target_faces, sharp=False, symmetry=False, seed=0):
    """Rebuilds obj as about target_faces quads: a voxel remesh sized from its bounds (watertight,
    thin parts may fuse), then QuadriFlow. UVs and attributes are lost; bake them back.
    Raises if the voxel result still has what QuadriFlow rejects (quadriflow_problems), or if
    QuadriFlow leaves the face count unchanged."""
    size = voxel_size(obj, target_faces)
    before = len(obj.data.polygons)
    ground = min(v.co.z for v in obj.data.vertices)
    # QuadriFlow's short-edge limit is absolute, and the voxel remesh leaves edges a fiftieth
    # of a voxel long: at a scale where a voxel is one unit, the limit is far below any of them.
    obj.data.transform(Matrix.Scale(1.0 / size, 4))
    try:
        voxel_faces = _quadriflow(obj, before, target_faces, sharp, symmetry, seed)
    finally:
        obj.data.transform(Matrix.Scale(size, 4))
        obj.data.update()
    faces = len(obj.data.polygons)
    if faces == voxel_faces or faces == 0:
        raise RuntimeError(
            "%s: QuadriFlow left %d faces (from %d): it rejected the mesh"
            % (obj.name, faces, voxel_faces)
        )
    for poly in obj.data.polygons:
        poly.use_smooth = True
    # The surface moves by up to half a voxel; re-ground after baking (normalize.set_origin).
    shift = min(v.co.z for v in obj.data.vertices) - ground
    return {
        "method": "remesh",
        "voxel_m": round(size, 6),
        "voxel_faces": voxel_faces,
        "faces": faces,
        "triangles": scene.triangles(obj, evaluated_mesh=False),
        "ground_shift_m": round(shift, 5),
    }


def _quadriflow(obj, before, target_faces, sharp, symmetry, seed):
    """The voxel remesh (one unit voxels) and QuadriFlow of remesh_quads; returns the voxel
    remesh's face count."""
    # The voxel_remesh operator, not a Remesh modifier: QuadriFlow rejects the modifier's output
    # as non-manifold (seen on 5.1.2), though bmesh finds it manifold.
    obj.data.remesh_voxel_size = 1.0
    obj.data.remesh_voxel_adaptivity = 0.0
    obj.data.use_remesh_fix_poles = True
    obj.data.use_remesh_preserve_volume = True
    scene.select([obj])
    scene.operator(bpy.ops.object.voxel_remesh, [obj])
    voxel_faces = len(obj.data.polygons)
    if voxel_faces in (0, before):
        raise RuntimeError(
            "%s: the voxel remesh left %d faces" % (obj.name, voxel_faces)
        )
    _collapse_short(obj.data)
    problems = quadriflow_problems(obj.data)
    if problems:
        raise RuntimeError(
            "%s: QuadriFlow would reject the voxel remesh: %s. Reduce with "
            "decimate_to instead"
            % (obj.name, ", ".join("%d %s" % (n, k) for k, n in problems.items()))
        )
    scene.operator(
        bpy.ops.object.quadriflow_remesh,
        [obj],
        mode="FACES",
        target_faces=int(target_faces),
        use_preserve_sharp=sharp,
        use_mesh_symmetry=symmetry,
        use_preserve_boundary=False,
        preserve_attributes=False,
        smooth_normals=False,
        seed=seed,
    )
    return voxel_faces


def reduce(obj, target_tris, prefer="remesh", protect_group=None, sharp=False):
    """Makes obj about target_tris triangles: by prefer ("remesh" or "decimate") first, then the
    other; obj's original mesh is restored before each retry. Returns the report of the method
    that worked, with each failure listed under "failed"."""
    original = obj.data.copy()
    order = ["remesh", "decimate"] if prefer == "remesh" else ["decimate", "remesh"]
    failed = []
    try:
        for method in order:
            if failed:
                _restore(obj, original)
            try:
                if method == "remesh":
                    report = remesh_quads(obj, max(target_tris // 2, 8), sharp=sharp)
                else:
                    report = decimate_to(obj, target_tris, protect_group=protect_group)
                    if not report["reached"]:
                        raise RuntimeError(
                            "decimation stalled at %d triangles" % report["triangles"]
                        )
            except RuntimeError as error:
                failed.append("%s: %s" % (method, error))
                continue
            report["failed"] = failed
            return report
        _restore(obj, original)
    finally:
        bpy.data.meshes.remove(original)
    raise RuntimeError("%s: every reduction failed: %s" % (obj.name, "; ".join(failed)))
