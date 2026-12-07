"""Bring a source model into the game's frame: one joined mesh, front facing -Y (the game's +Z),
at its real size, its origin at the bottom-centre, its transforms applied.
"""

import math

import bpy
import numpy as np
from mathutils import Matrix, Vector

from . import scene

# The yaw (degrees about +Z) that turns a model facing each axis to face -Y.
FORWARD_YAW = {"-Y": 0.0, "+X": -90.0, "+Y": 180.0, "-X": 90.0}


def join(objects, name):
    """Joins mesh objects into one named object, parents cleared and transforms applied."""
    meshes = [o for o in objects if o.type == "MESH"]
    if not meshes:
        raise ValueError(
            "nothing to join: no mesh among %s" % [o.name for o in objects]
        )
    for obj in meshes:
        scene.apply_transforms(obj)
    target = meshes[0]
    if len(meshes) > 1:
        before = len(bpy.data.objects)
        scene.select(meshes, active=target)
        scene.operator(bpy.ops.object.join, meshes, active=target)
        if len(bpy.data.objects) != before - len(meshes) + 1:
            raise RuntimeError("join left %s's parts separate" % name)
    target.name = name
    target.data.name = name
    return target


def import_source(path, name, merge_vertices=False):
    """Imports a GLB/glTF/FBX/OBJ as one joined mesh object called name; other imported objects
    (empties, cameras, lights) are deleted. Armatures are refused: rigged sources need care."""
    new = scene.import_file(path, merge_vertices=merge_vertices)
    if any(o.type == "ARMATURE" for o in new):
        raise ValueError(
            "%s has an armature: normalize it by hand, not with import_source" % path
        )
    others = [o for o in new if o.type != "MESH"]
    obj = join([o for o in new if o.type == "MESH"], name)
    scene.remove(others)
    return obj


def points(obj):
    """obj's mesh vertex positions (object space) as an (n, 3) array."""
    co = np.empty(len(obj.data.vertices) * 3, np.float64)
    obj.data.vertices.foreach_get("co", co)
    return co.reshape(-1, 3)


def face_front(obj, yaw=None, forward=None):
    """Turns obj's mesh about Z so its front faces -Y: by yaw degrees, or from forward, the axis
    it faces now ("+X", "-X", "+Y", "-Y")."""
    if yaw is None:
        if forward not in FORWARD_YAW:
            raise ValueError(
                "forward must be one of %s, not %r" % (sorted(FORWARD_YAW), forward)
            )
        yaw = FORWARD_YAW[forward]
    if yaw:
        obj.data.transform(Matrix.Rotation(math.radians(yaw), 4, "Z"))
        obj.data.update()
    return yaw


def scale_to(obj, height=None, size=None, uniform=True):
    """Scales obj's mesh to a height (Z, metres) or a size (x, y, z; None to leave an axis free).
    Uniform scaling takes the mean factor of the given axes; returns the (x, y, z) factors."""
    co = points(obj)
    extent = co.max(axis=0) - co.min(axis=0)
    if height is not None:
        want = (None, None, height)
    elif size is not None:
        want = tuple(size)
    else:
        raise ValueError("scale_to needs a height or a size")
    factors = [
        w / e if w is not None and e > 0 else None
        for w, e in zip(want, extent, strict=True)
    ]
    given = [f for f in factors if f is not None]
    if not given:
        raise ValueError(
            "%s: give a height or at least one size axis (extent %s)"
            % (obj.name, extent)
        )
    if uniform:
        factors = [sum(given) / len(given)] * 3
    else:
        factors = [f if f is not None else 1.0 for f in factors]
    obj.data.transform(Matrix.Diagonal((*factors, 1.0)))
    obj.data.update()
    return tuple(factors)


def set_origin(obj, point=None, mode="bottom"):
    """Moves obj's mesh so the origin sits at point (object space), or by mode: "bottom" (the
    bounding box's bottom-centre) or "footprint" (z min, x and y the mean of the lowest 5%)."""
    co = points(obj)
    low, high = co.min(axis=0), co.max(axis=0)
    if point is not None:
        target = Vector(point)
    elif mode == "bottom":
        target = Vector(((low[0] + high[0]) / 2, (low[1] + high[1]) / 2, low[2]))
    elif mode == "footprint":
        foot = co[co[:, 2] <= low[2] + 0.05 * (high[2] - low[2])]
        target = Vector((foot[:, 0].mean(), foot[:, 1].mean(), low[2]))
    else:
        raise ValueError("origin mode must be bottom or footprint, not %r" % mode)
    obj.data.transform(Matrix.Translation(-target))
    obj.data.update()
    return target


def normalize(obj, yaw=None, forward=None, height=None, size=None, origin="bottom"):
    """Applies obj's transforms, turns it to face -Y, scales it and sets its origin; returns a
    report of what it did, with the final dimensions."""
    scene.apply_transforms(obj)
    turned = face_front(obj, yaw=yaw, forward=forward) if (yaw or forward) else 0.0
    factors = (
        scale_to(obj, height=height, size=size) if (height or size) else (1.0, 1.0, 1.0)
    )
    moved = set_origin(obj, mode=origin)
    obj.location = (0.0, 0.0, 0.0)
    co = points(obj)
    return {
        "yaw_deg": turned,
        "scale": [round(f, 6) for f in factors],
        "origin_shift": [round(v, 6) for v in moved],
        "dimensions_m": [round(float(v), 4) for v in co.max(axis=0) - co.min(axis=0)],
    }
