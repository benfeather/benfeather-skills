"""Mesh measurements shared by repair and audit: world-space bmesh copies, islands, welding
tolerance, signed volume and coplanar overlaps.
"""

import math

import bmesh
import bpy
from mathutils import Vector

from . import scene


def bmesh_of(obj, world=True, evaluated=True):
    """A new bmesh of obj's mesh (evaluated unless told not), in world space unless world is
    False. The caller frees it."""
    bm = bmesh.new()
    if evaluated:
        with scene.evaluated(obj) as mesh:
            bm.from_mesh(mesh)
    else:
        bm.from_mesh(obj.data)
    if world:
        bm.transform(obj.matrix_world)
    return bm


def diagonal(bm):
    """The bmesh's bounding-box diagonal in its own units (1.0 when empty)."""
    if not bm.verts:
        return 1.0
    lo = Vector(
        (
            min(v.co.x for v in bm.verts),
            min(v.co.y for v in bm.verts),
            min(v.co.z for v in bm.verts),
        )
    )
    hi = Vector(
        (
            max(v.co.x for v in bm.verts),
            max(v.co.y for v in bm.verts),
            max(v.co.z for v in bm.verts),
        )
    )
    return max((hi - lo).length, 1e-9)


def weld_distance(bm):
    """A merge distance scaled to the mesh: 1e-5 of its diagonal, at least 1 micron."""
    return max(diagonal(bm) * 1e-5, 1e-6)


def weld(bm, dist=None):
    """Merges vertices closer than dist (weld_distance by default); returns how many went."""
    before = len(bm.verts)
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=dist or weld_distance(bm))
    return before - len(bm.verts)


def islands(bm):
    """The bmesh's faces grouped into edge-connected islands, as lists of faces."""
    seen = set()
    out = []
    for start in bm.faces:
        if start in seen:
            continue
        seen.add(start)
        group, stack = [], [start]
        while stack:
            face = stack.pop()
            group.append(face)
            for edge in face.edges:
                for other in edge.link_faces:
                    if other not in seen:
                        seen.add(other)
                        stack.append(other)
        out.append(group)
    return out


def signed_volume(faces):
    """The signed volume enclosed by faces (negative when they face inward)."""
    total = 0.0
    for face in faces:
        verts = [v.co for v in face.verts]
        for i in range(1, len(verts) - 1):
            total += verts[0].dot(verts[i].cross(verts[i + 1])) / 6.0
    return total


def is_closed(faces):
    """True when every edge of faces is shared by exactly two faces."""
    return all(len(e.link_faces) == 2 for f in faces for e in f.edges)


def combined(objects):
    """One world-space bmesh of all objects' evaluated meshes, for checks across objects."""
    bm = bmesh.new()
    for obj in objects:
        part = bmesh_of(obj)
        mesh = bpy.data.meshes.new("blendkit_tmp")
        part.to_mesh(mesh)
        part.free()
        bm.from_mesh(mesh)
        bpy.data.meshes.remove(mesh)
    return bm


def coplanar_overlaps(bm, limit=200000):
    """Counts pairs of faces in the same plane (either facing) that overlap and share no vertex,
    the z-fighting kind. Returns (pairs, checked) where checked is False if limit tests ran out."""
    tol = weld_distance(bm) * 10
    buckets = {}
    for face in bm.faces:
        n = face.normal
        if n.length < 0.5:
            continue
        # Round before choosing a sign (+ 0.0 turns -0.0 into 0.0), so a plane's two facings
        # and its noisy copies share a bucket.
        rounded = tuple(round(c, 2) + 0.0 for c in n)
        sign = 1.0 if rounded >= (0.0, 0.0, 0.0) else -1.0
        key = (
            *tuple(c * sign + 0.0 for c in rounded),
            round(face.verts[0].co.dot(n) * sign / tol),
        )
        buckets.setdefault(key, []).append(face)
    pairs, tests = 0, 0
    for faces in buckets.values():
        boxes = [_box(f) for f in faces]
        for i in range(len(faces)):
            for j in range(i + 1, len(faces)):
                tests += 1
                if tests > limit:
                    return pairs, False
                if not _boxes_meet(boxes[i], boxes[j], tol):
                    continue
                if set(faces[i].verts) & set(faces[j].verts):
                    continue
                if _overlap(faces[i], faces[j]):
                    pairs += 1
    return pairs, True


def _box(face):
    cos = [v.co for v in face.verts]
    return (
        Vector([min(c[k] for c in cos) for k in range(3)]),
        Vector([max(c[k] for c in cos) for k in range(3)]),
    )


def _boxes_meet(a, b, tol):
    return all(a[0][k] <= b[1][k] + tol and b[0][k] <= a[1][k] + tol for k in range(3))


def _overlap(a, b):
    """True if coplanar faces a and b overlap: a centre or corner of one inside the other (misses
    only overlaps where edges cross without any corner inside)."""
    return any(
        _inside(p, b) for p in [a.calc_center_median()] + [v.co for v in a.verts]
    ) or any(_inside(p, a) for p in [b.calc_center_median()] + [v.co for v in b.verts])


def _inside(point, face):
    """True if point (in face's plane) lies inside face: the winding test on its fan."""
    n = face.normal
    cos = [v.co for v in face.verts]
    angle = 0.0
    for i in range(len(cos)):
        a, b = cos[i] - point, cos[(i + 1) % len(cos)] - point
        if a.length < 1e-12 or b.length < 1e-12:
            return False
        angle += math.copysign(a.angle(b), n.dot(a.cross(b)))
    return abs(angle) > 1.5 * math.pi
