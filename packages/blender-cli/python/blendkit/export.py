"""GLB export with Godot-friendly settings, and the re-import check: load the GLB into an empty
scene and compare triangles, dimensions, ground, materials and textures with what was exported.
Both sides are measured in the rest pose, so an animated rig doesn't move the bounds; check
animation separately.
"""

import contextlib
import json
import os
import re

import bpy

from . import materials, scene
from .audit import GROUND_TOL, check_pivot

SETTINGS = dict(
    export_format="GLB",
    use_selection=True,
    use_active_scene=True,
    export_yup=True,
    export_apply=True,
    export_texcoords=True,
    export_normals=True,
    export_tangents=True,
    export_materials="EXPORT",
    export_image_format="AUTO",
    export_cameras=False,
    export_lights=False,
    export_skins=True,
    export_def_bones=True,
    export_influence_nb=4,
    export_extras=False,
)


def _with_armatures(objects):
    """objects plus any armature that deforms one of them; raises if a skinned mesh isn't
    parented to its armature (the exporter needs that)."""
    out = list(objects)
    for obj in objects:
        for mod in getattr(obj, "modifiers", []):
            if mod.type != "ARMATURE" or mod.object is None:
                continue
            if obj.parent != mod.object:
                raise ValueError(
                    "%s is skinned to %s but not parented to it"
                    % (obj.name, mod.object.name)
                )
            if mod.object not in out:
                out.append(mod.object)
    return out


def export_glb(objects, path, **overrides):
    """Exports exactly objects (plus their armatures) to a GLB at path with SETTINGS (overrides
    win); returns path. A GLB already at path is overwritten, and Godot's .import beside it, which
    holds its uid and import settings, left alone. Meshes with shape keys export without applying modifiers, which would
    drop the keys."""
    objects = _with_armatures(objects)
    if not objects:
        raise ValueError("nothing to export to %s" % path)
    settings = dict(SETTINGS, **overrides)
    if any(getattr(o.data, "shape_keys", None) for o in objects):
        settings["export_apply"] = False
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    scene.select(objects)
    scene.operator(
        bpy.ops.export_scene.gltf, objects, filepath=os.path.abspath(path), **settings
    )
    if not os.path.isfile(path) or os.path.getsize(path) < 20:
        raise RuntimeError("export to %s wrote no GLB" % path)
    return path


def read_glb(path):
    """A GLB's JSON (as a dict) and its binary chunk (bytes)."""
    with open(path, "rb") as file:
        data = file.read()
    if data[:4] != b"glTF":
        raise ValueError("%s isn't a GLB" % path)
    length = int.from_bytes(data[12:16], "little")
    gltf = json.loads(data[20 : 20 + length])
    rest = data[20 + length :]
    return gltf, rest[8:] if len(rest) >= 8 else b""


@contextlib.contextmanager
def rest_pose(objects):
    """Within it, the armatures among objects and those deforming them are in their rest pose;
    their pose setting is put back after."""
    arms = {o.data for o in objects if o.type == "ARMATURE"}
    arms |= {
        m.object.data
        for o in objects
        for m in getattr(o, "modifiers", [])
        if m.type == "ARMATURE" and m.object is not None
    }
    was = [(a, a.pose_position) for a in arms]
    for arm in arms:
        arm.pose_position = "REST"
    bpy.context.view_layer.update()
    try:
        yield
    finally:
        for arm, position in was:
            arm.pose_position = position
        bpy.context.view_layer.update()


def measure(objects):
    """The numbers the re-import check compares: triangles, dimensions (m), ground z and top z
    (the lowest and highest points), material names and image sizes, over objects' evaluated
    meshes in the rest pose."""
    with rest_pose(objects):
        return _measure([o for o in objects if o.type == "MESH"])


def _measure(meshes):
    lo, hi = scene.bounds(meshes)
    mats = sorted({m.name for o in meshes for m in o.data.materials if m})
    unique = {
        n.image
        for o in meshes
        for m in o.data.materials
        if m
        for n in m.node_tree.nodes
        if n.type == "TEX_IMAGE" and n.image
    }
    images = sorted((i.size[0], i.size[1]) for i in unique)
    return {
        "triangles": sum(scene.triangles(o) for o in meshes),
        "dimensions": [round(float(v), 5) for v in hi - lo],
        "ground_z": round(float(lo.z), 5),
        "top_z": round(float(hi.z), 5),
        "materials": mats,
        "images": [list(s) for s in images],
    }


def _still(objects):
    """Stops the import's animation so the frame doesn't matter: armatures go to rest, and the
    actions the importer made active are unassigned (they stay in their muted NLA tracks)."""
    for obj in objects:
        if obj.type == "ARMATURE":
            obj.data.pose_position = "REST"
        for owner in (obj, getattr(obj.data, "shape_keys", None)):
            anim = getattr(owner, "animation_data", None)
            if anim is not None and anim.action is not None:
                anim.action = None


@contextlib.contextmanager
def _settings_group_aside():
    """Within it, the open file's glTF Material Output group, if any, goes by another name; its
    name is put back after, even on error. The glTF importer reuses any group by that name and
    assumes it has its own Blender's sockets (io_scene_gltf2 5.2 reads "Iridescence Factor"), so
    an older group, or the Occlusion-only one materials.occlusion_output builds, breaks it.
    Upstream: KhronosGroup/glTF-Blender-IO#2746 (closed unresolved); drop this once fixed."""
    group = bpy.data.node_groups.get(materials.GLTF_OUTPUT)
    if group is None:
        yield
        return
    group.name = materials.GLTF_OUTPUT + " (blendkit: set aside)"
    try:
        yield
    finally:
        group.name = materials.GLTF_OUTPUT


def reimport(path, inspect=None):
    """Imports the GLB into a new empty scene, stills its animation (armatures in rest, no
    active action), runs inspect on its objects (measure by default) and deletes everything it
    brought; the current scene is left as it was. Returns inspect's result."""
    # Set aside before the import so it builds its own group, which the cleanup removes before
    # the name goes back.
    with _settings_group_aside():
        return _reimport(path, inspect)


def _reimport(path, inspect):
    before = {kind: set(getattr(bpy.data, kind)[:]) for kind in scene.OWNED_DATA}
    tmp = bpy.data.scenes.new("blendkit_reimport")
    window = bpy.context.window
    home = window.scene if window else None
    try:
        # The importer reads context.object for armatures, which follows the window's scene,
        # not an overridden view layer: switch the window when there is one.
        if window:
            window.scene = tmp
        with bpy.context.temp_override(scene=tmp, view_layer=tmp.view_layers[0]):
            bpy.ops.import_scene.gltf(
                filepath=os.path.abspath(path), disable_bone_shape=True
            )
            _still(tmp.objects)
            tmp.view_layers[0].update()
            found = (inspect or measure)(tmp.objects[:])
    finally:
        if window:
            window.scene = home
        for kind in scene.OWNED_DATA:
            data = getattr(bpy.data, kind)
            for block in data[:]:
                if block not in before[kind]:
                    data.remove(block)
        bpy.data.scenes.remove(tmp)
    return found


def audit_glb(path, **options):
    """The finish audit: imports the exported GLB fresh (what the engine gets, not the .blend it
    was built from) and runs audit.audit on its meshes in the rest pose, options passed on (budget, texel,
    symmetric...). The current scene is left as it was. Returns audit's report."""
    from . import audit

    def run(objects):
        meshes = [o for o in objects if o.type == "MESH"]
        if not meshes:
            raise ValueError("%s has no mesh objects" % path)
        return audit.audit(meshes, seams_split=True, **options)

    return reimport(path, run)


def glb_facts(path):
    """Facts read straight from the GLB's JSON: node scales, double-sided materials, images,
    whether normal-mapped primitives carry tangents."""
    gltf, _ = read_glb(path)
    mats = gltf.get("materials", [])
    normal_mapped = {i for i, m in enumerate(mats) if "normalTexture" in m}
    missing_tangents = sum(
        1
        for mesh in gltf.get("meshes", [])
        for p in mesh["primitives"]
        if p.get("material") in normal_mapped and "TANGENT" not in p["attributes"]
    )
    return {
        "scaled_nodes": [
            n.get("name", "?")
            for n in gltf.get("nodes", [])
            if any(abs(s - 1.0) > 1e-4 for s in n.get("scale", [1, 1, 1]))
        ],
        "double_sided": [m.get("name", "?") for m in mats if m.get("doubleSided")],
        "images": [
            i.get("mimeType", i.get("uri", "?")) for i in gltf.get("images", [])
        ],
        "missing_tangents": missing_tangents,
    }


# The measure() key and the name problems give each pivot's side of the bounds.
_PIVOT_SIDE = {"bottom": ("ground_z", "ground z"), "top": ("top_z", "top z")}


def compare(expected, found, pivot="bottom"):
    """Differences between two measure() dicts: triangles equal, dimensions within 1%, the
    pivot's side (ground z, or top z for pivot "top") within 1 mm, the same materials and image
    sizes. Returns a list of strings."""
    key, name = _PIVOT_SIDE[pivot]
    diffs = []
    if expected["triangles"] != found["triangles"]:
        diffs.append(
            "triangles %d, re-imported %d" % (expected["triangles"], found["triangles"])
        )
    for axis, a, b in zip(
        "xyz", expected["dimensions"], found["dimensions"], strict=True
    ):
        if abs(a - b) > 0.01 * max(abs(a), 1e-6):
            diffs.append("%s size %.4f m, re-imported %.4f m" % (axis, a, b))
    if abs(expected[key] - found[key]) > GROUND_TOL:
        diffs.append(
            "%s %.4f m, re-imported %.4f m" % (name, expected[key], found[key])
        )
    # The re-import's names get .001 when the open file already holds the originals.
    if set(expected["materials"]) != {
        re.sub(r"\.\d{3}$", "", m) for m in found["materials"]
    }:
        diffs.append(
            "materials %s, re-imported %s" % (expected["materials"], found["materials"])
        )
    if sorted(map(tuple, expected["images"])) != sorted(map(tuple, found["images"])):
        diffs.append(
            "image sizes %s, re-imported %s" % (expected["images"], found["images"])
        )
    return diffs


def check_glb(path, objects=None, budget=None, height=None, pivot="bottom"):
    """The re-import check: re-imports the GLB and compares it with objects (when given), the
    triangle budget and the height (within 1%), both sides in the rest pose. pivot says which
    point must sit within 1 mm of z 0: "bottom" the lowest (a prop on the floor), "top" the
    highest (a fixture hung from its mount). Returns {ok, found, facts, problems}."""
    check_pivot(pivot)
    key, name = _PIVOT_SIDE[pivot]
    found = reimport(path)
    facts = glb_facts(path)
    problems = compare(measure(objects), found, pivot) if objects else []
    if budget is not None and found["triangles"] > budget:
        problems.append(
            "triangles %d over the budget %d" % (found["triangles"], budget)
        )
    if height is not None and abs(found["dimensions"][2] - height) > 0.01 * height:
        problems.append(
            "height %.4f m, wanted %.4f m" % (found["dimensions"][2], height)
        )
    if abs(found[key]) > GROUND_TOL:
        problems.append("%s %.4f m, not 0" % (name, found[key]))
    if facts["scaled_nodes"]:
        problems.append("nodes with scale != 1: %s" % facts["scaled_nodes"])
    if facts["double_sided"]:
        problems.append(
            "double-sided (no backface culling): %s" % facts["double_sided"]
        )
    if facts["missing_tangents"]:
        problems.append(
            "%d normal-mapped primitives without tangents" % facts["missing_tangents"]
        )
    return {"ok": not problems, "found": found, "facts": facts, "problems": problems}
