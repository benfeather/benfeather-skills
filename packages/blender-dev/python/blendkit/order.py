"""Element order by position: renumber a mesh's vertices, edges and faces from where they are, so
every later step sees one order however the mesh was numbered. Some bmesh operators number new
elements by pointer, so differently in each process (extrude does), and later steps pass that on
(the Decimate modifier's collapse keeps the geometry but follows its input's numbering). Exports
write elements in index order, and steps that break ties by index follow it, so a rerun differs.
"""

import bmesh
import numpy as np


def by_position(mesh):
    """Renumbers mesh's vertices by position (then by their neighbours' positions, for coincident
    ones), then its edges and faces by their vertices' new numbers; each edge lists its lower
    vertex first. Each face keeps its corners' winding and starting corner. UVs, vertex groups, shape keys, materials and other attributes
    stay on their elements. Only exactly coincident vertices with coincident neighbours keep
    their old relative order."""
    bm = bmesh.new()
    try:
        bm.from_mesh(mesh)
        _sort(
            bm.verts,
            lambda v: (
                v.co.to_tuple(),
                sorted(e.other_vert(v).co.to_tuple() for e in v.link_edges),
            ),
        )
        _sort(bm.edges, lambda e: sorted(v.index for v in e.verts))
        _sort(bm.faces, lambda f: (sorted(v.index for v in f.verts), f.material_index))
        bm.to_mesh(mesh)
    finally:
        bm.free()
    # An edge's ends come in either order; faces and attributes refer to the edge, not its ends.
    ends = np.empty(len(mesh.edges) * 2, np.int32)
    mesh.edges.foreach_get("vertices", ends)
    mesh.edges.foreach_set("vertices", np.sort(ends.reshape(-1, 2), axis=1).ravel())
    mesh.update()


def _sort(seq, key):
    """Sorts a bmesh sequence by key (which BMElemSeq.sort can't take: it wants a number) and
    renumbers it."""
    rank = {e: i for i, e in enumerate(sorted(seq, key=key))}
    seq.sort(key=lambda e: rank[e])
    seq.index_update()
