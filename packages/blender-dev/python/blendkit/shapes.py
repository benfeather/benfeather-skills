"""Hard-surface shapes as bmesh, for modelled props: each shape is a fresh bmesh placed by its
arguments (metres, Z up); a Part gathers shapes into one object with its materials.

Lifted from pests-included's hard_surface.py; materials are passed in rather than looked up.
"""

import itertools
import math

import bmesh
import bpy
from mathutils import Matrix, Vector

# Faces meeting at more than this keep a hard edge; bevel and chamfer facets shade smooth.
SHARP_ANGLE = math.radians(50.0)


class Part:
    """One output object's geometry, gathered as shapes are added, with its materials."""

    def __init__(self, name, mats, uv=False):
        self.name = name
        self.mats = list(mats)
        self.bm = bmesh.new()
        self.uv = self.bm.loops.layers.uv.new("UVMap") if uv else None

    def take(self, src, material, uvs=None):
        """Moves bmesh src in (freeing it) with material, one of the Part's; uvs maps a source
        face index to its loops' (u, v) when the Part has UVs."""
        index = self.mats.index(material)
        src.verts.index_update()
        src.faces.index_update()
        verts = [self.bm.verts.new(v.co) for v in src.verts]
        for f in src.faces:
            face = self.bm.faces.new([verts[v.index] for v in f.verts])
            face.material_index = index
            face.smooth = True
            if self.uv is not None:
                coords = uvs.get(f.index) if uvs else None
                for k, loop in enumerate(face.loops):
                    loop[self.uv].uv = coords[k] if coords else (0.0, 0.0)
        src.free()

    def build(self, collection=None, parent=None, weighted_normals=True):
        """Makes the object: normals outward, edges past SHARP_ANGLE sharp, a Weighted Normal
        modifier so big flat faces shade flat; linked to collection (the scene's by default)."""
        me = bpy.data.meshes.new(self.name)
        # Every shape is closed, so each face can be turned outward.
        bmesh.ops.recalc_face_normals(self.bm, faces=self.bm.faces[:])
        self.bm.to_mesh(me)
        self.bm.free()
        for mat in self.mats:
            me.materials.append(mat)
        me.set_sharp_from_angle(angle=SHARP_ANGLE)
        ob = bpy.data.objects.new(self.name, me)
        (collection or bpy.context.scene.collection).objects.link(ob)
        if weighted_normals:
            mod = ob.modifiers.new("WeightedNormal", "WEIGHTED_NORMAL")
            mod.mode = "FACE_AREA"
            mod.weight = 50
            mod.keep_sharp = True
        if parent is not None:
            ob.parent = parent
        return ob


def _done(bm):
    bm.verts.index_update()
    bm.faces.index_update()
    return bm


def box(size, centre, bevel=0.0, segments=2, rotate_z=0.0, upright=False):
    """A box of size (x, y, z) at centre, its edges bevelled by bevel; upright bevels only its
    four vertical edges, for a bar whose ends are hidden."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    if bevel > 0.0:
        edges = bm.edges[:]
        if upright:
            edges = [
                e
                for e in edges
                if abs((e.verts[0].co - e.verts[1].co).normalized().z) > 0.9
            ]
        bmesh.ops.bevel(
            bm,
            geom=edges,
            offset=bevel,
            offset_type="OFFSET",
            segments=segments,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )
    if rotate_z:
        bmesh.ops.rotate(
            bm, verts=bm.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(rotate_z, 3, "Z")
        )
    bmesh.ops.translate(bm, vec=Vector(centre), verts=bm.verts)
    return _done(bm)


def frustum(bottom, top, z0, z1, centre=(0.0, 0.0), bevel=0.0):
    """A box tapering from bottom (x, y) at z0 to top (x, y) at z1."""
    bm = box((1.0, 1.0, z1 - z0), (0.0, 0.0, (z0 + z1) / 2.0))
    for v in bm.verts:
        w = top if v.co.z > (z0 + z1) / 2.0 else bottom
        v.co.x *= w[0]
        v.co.y *= w[1]
    if bevel > 0.0:
        bmesh.ops.bevel(
            bm,
            geom=bm.edges[:],
            offset=bevel,
            segments=2,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )
    bmesh.ops.translate(bm, vec=Vector((centre[0], centre[1], 0.0)), verts=bm.verts)
    return _done(bm)


def lathe(profile, segments, closed=False, centre=(0.0, 0.0, 0.0)):
    """Revolves profile [(r, z), ...] round Z. Open, it must start and end on the axis (r 0), a
    solid; closed, it is a loop, a ring."""
    bm = bmesh.new()
    rings = []
    for r, z in profile:
        if r <= 1e-6:
            rings.append(
                [bm.verts.new((centre[0], centre[1], centre[2] + z))] * segments
            )
            continue
        rings.append(
            [
                bm.verts.new(
                    (
                        centre[0] + r * math.cos(2.0 * math.pi * s / segments),
                        centre[1] + r * math.sin(2.0 * math.pi * s / segments),
                        centre[2] + z,
                    )
                )
                for s in range(segments)
            ]
        )
    count = len(rings) if closed else len(rings) - 1
    for k in range(count):
        a, b = rings[k], rings[(k + 1) % len(rings)]
        for s in range(segments):
            n = (s + 1) % segments
            unique = []
            for v in (a[s], a[n], b[n], b[s]):
                if v not in unique:
                    unique.append(v)
            if len(unique) >= 3:
                bm.faces.new(unique)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    return _done(bm)


def chamfered_rect(r0, r1, z0, z1, c):
    """A closed lathe profile: a rectangle's section with its corners chamfered by c."""
    return [
        (r0 + c, z0),
        (r1 - c, z0),
        (r1, z0 + c),
        (r1, z1 - c),
        (r1 - c, z1),
        (r0 + c, z1),
        (r0, z1 - c),
        (r0, z0 + c),
    ]


def rod(radius, z0, z1, segments=16, c=0.002, centre=(0.0, 0.0)):
    """A solid round rod along Z from z0 to z1 with chamfered ends."""
    return lathe(
        [
            (0.0, z0),
            (radius - c, z0),
            (radius, z0 + c),
            (radius, z1 - c),
            (radius - c, z1),
            (0.0, z1),
        ],
        segments,
        centre=(centre[0], centre[1], 0.0),
    )


def ball(radius, z, segments=16, rings=8):
    """A sphere of radius centred at height z."""
    profile = [
        (
            radius * math.sin(math.pi * k / rings),
            z - radius * math.cos(math.pi * k / rings),
        )
        for k in range(rings + 1)
    ]
    profile[0] = (0.0, profile[0][1])
    profile[-1] = (0.0, profile[-1][1])
    return lathe(profile, segments)


def disc(radius, z, thickness, segments):
    """A thin round slab, its faces mapped flat 0 to 1 across it. Returns (bmesh, uvs by face)."""
    bm = lathe(
        [(0.0, z), (radius, z), (radius, z + thickness), (0.0, z + thickness)], segments
    )
    uvs = {
        f.index: [
            (c.vert.co.x / (2 * radius) + 0.5, c.vert.co.y / (2 * radius) + 0.5)
            for c in f.loops
        ]
        for f in bm.faces
    }
    return bm, uvs


def panel(a0, a1, r_out, thickness, z0, z1, facets):
    """A curved slab of a drum between angles a0 and a1, facets flat strips across; UVs 0 to 1
    across and up its inner and outer faces. Returns (bmesh, uvs by face index)."""
    bm = bmesh.new()
    r_in = r_out - thickness
    outer, inner = [], []
    for k in range(facets + 1):
        a = a0 + (a1 - a0) * k / facets
        ca, sa = math.cos(a), math.sin(a)
        outer.append(
            (
                bm.verts.new((r_out * ca, r_out * sa, z0)),
                bm.verts.new((r_out * ca, r_out * sa, z1)),
            )
        )
        inner.append(
            (
                bm.verts.new((r_in * ca, r_in * sa, z0)),
                bm.verts.new((r_in * ca, r_in * sa, z1)),
            )
        )
    uvs = {}
    for k in range(facets):
        u0, u1 = k / facets, (k + 1) / facets
        f = bm.faces.new([outer[k][0], outer[k + 1][0], outer[k + 1][1], outer[k][1]])
        uvs[f] = [(u0, 0.0), (u1, 0.0), (u1, 1.0), (u0, 1.0)]
        f = bm.faces.new([inner[k + 1][0], inner[k][0], inner[k][1], inner[k + 1][1]])
        uvs[f] = [(1.0 - u1, 0.0), (1.0 - u0, 0.0), (1.0 - u0, 1.0), (1.0 - u1, 1.0)]
        bm.faces.new([outer[k][1], outer[k + 1][1], inner[k + 1][1], inner[k][1]])
        bm.faces.new([inner[k][0], inner[k + 1][0], outer[k + 1][0], outer[k][0]])
    bm.faces.new([inner[0][0], outer[0][0], outer[0][1], inner[0][1]])
    bm.faces.new([outer[-1][0], inner[-1][0], inner[-1][1], outer[-1][1]])
    _done(bm)
    return bm, {f.index: c for f, c in uvs.items()}


def flat_panel(size, centre, rotate_z=0.0):
    """A thin flat slab, x across, z up, y its thickness; UVs 0 to 1 on both broad faces.
    Returns (bmesh, uvs by face index)."""
    bm = box(size, centre, rotate_z=rotate_z)
    uvs = {}
    turn = Matrix.Rotation(-rotate_z, 3, "Z")
    for f in bm.faces:
        n = turn @ f.normal
        if abs(n.y) < 0.9:
            continue
        coords = []
        for v in f.verts:
            local = turn @ (v.co - Vector(centre))
            u = local.x / size[0] + 0.5
            coords.append((u if n.y < 0 else 1.0 - u, local.z / size[2] + 0.5))
        uvs[f.index] = coords
    return bm, uvs


def tube(points, radius, segments=12, cap=True):
    """A round tube of radius swept along points [(x, y, z), ...], its rings carried round bends
    by parallel transport so it never twists; capped flat at both ends."""
    pts = [Vector(p) for p in points]
    tangents = [
        (pts[min(k + 1, len(pts) - 1)] - pts[max(k - 1, 0)]).normalized()
        for k in range(len(pts))
    ]
    t0 = tangents[0]
    normal = t0.cross(
        Vector((0, 0, 1)) if abs(t0.z) < 0.9 else Vector((1, 0, 0))
    ).normalized()
    bm = bmesh.new()
    rings = []
    for k, p in enumerate(pts):
        t = tangents[k]
        if k:
            normal = (normal - t * normal.dot(t)).normalized()
        binormal = t.cross(normal)
        rings.append(
            [
                bm.verts.new(
                    p
                    + (
                        normal * math.cos(2 * math.pi * s / segments)
                        + binormal * math.sin(2 * math.pi * s / segments)
                    )
                    * radius
                )
                for s in range(segments)
            ]
        )
    for a, b in itertools.pairwise(rings):
        for s in range(segments):
            n = (s + 1) % segments
            bm.faces.new([a[s], a[n], b[n], b[s]])
    if cap:
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    return _done(bm)


def arc(centre, radius, a0, a1, steps, plane="yz"):
    """Points along a circle's arc from angle a0 to a1 (radians) about centre, in plane "yz",
    "xz" or "xy" (the first named axis at angle 0)."""
    c = Vector(centre)
    out = []
    for k in range(steps + 1):
        a = a0 + (a1 - a0) * k / steps
        u, v = radius * math.cos(a), radius * math.sin(a)
        out.append(
            {
                "yz": (c.x, c.y + u, c.z + v),
                "xz": (c.x + u, c.y, c.z + v),
                "xy": (c.x + u, c.y + v, c.z),
            }[plane]
        )
    return out


def turned(bm, to="x"):
    """Turns a bmesh built round Z to lie along X or Y, about the origin."""
    m = Matrix.Rotation(math.pi / 2, 3, "Y" if to == "x" else "X")
    bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=m)
    return bm


def moved(bm, offset):
    """Moves a bmesh by offset (x, y, z)."""
    bmesh.ops.translate(bm, vec=Vector(offset), verts=bm.verts)
    return bm


def cylinder_uvs(bm, circumference):
    """UVs for a lathe: side faces wrapped round (a full turn spans circumference metres of
    texture, v up in metres), flat faces mapped from above. Returns uvs by face index."""
    uvs = {}
    for f in bm.faces:
        if abs(f.normal.z) > 0.7:
            uvs[f.index] = [(c.vert.co.x, c.vert.co.y) for c in f.loops]
            continue
        centre = f.calc_center_median()
        centre_a = math.atan2(centre.y, centre.x)
        coords = []
        for corner in f.loops:
            a = math.atan2(corner.vert.co.y, corner.vert.co.x)
            # Keep a face from straddling the seam.
            if a - centre_a > math.pi:
                a -= 2 * math.pi
            elif centre_a - a > math.pi:
                a += 2 * math.pi
            coords.append((a / (2 * math.pi) * circumference, corner.vert.co.z))
        uvs[f.index] = coords
    return uvs
