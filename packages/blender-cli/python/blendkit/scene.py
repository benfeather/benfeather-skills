"""Scene plumbing: open, import and save; the hidden SRC collection for untouched originals;
ownership tags so a rerun of a build script deletes only what it made; and safe wrappers for
operators, edit mode, evaluated meshes and applying transforms or modifiers.
"""

import contextlib
import os

import bpy
import numpy as np
from mathutils import Matrix, Vector

OWNER = "blendkit_owner"  # custom property: the build tag that made a datablock
SOURCE = "blendkit_source"  # custom property: a stashed original's key
SRC = "SRC"
IMPORTERS = {
    ".glb": lambda p, merge: bpy.ops.import_scene.gltf(
        filepath=p, merge_vertices=merge
    ),
    ".gltf": lambda p, merge: bpy.ops.import_scene.gltf(
        filepath=p, merge_vertices=merge
    ),
    ".fbx": lambda p, merge: bpy.ops.import_scene.fbx(
        filepath=p, use_custom_normals=True
    ),
    ".obj": lambda p, merge: bpy.ops.wm.obj_import(filepath=p),
}
OWNED_DATA = (
    "objects",
    "meshes",
    "materials",
    "images",
    "node_groups",
    "collections",
    "cameras",
    "lights",
    "armatures",
    "actions",
)


def units(scene=None):
    """Sets metric units at scale 1 (1 unit = 1 m)."""
    scene = scene or bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0
    scene.unit_settings.length_unit = "METERS"


def reset():
    """Starts an empty factory scene in metric units."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    units()


def import_file(path, merge_vertices=False):
    """Imports a GLB/glTF/FBX/OBJ into the current scene; returns the new objects."""
    ext = os.path.splitext(path)[1].lower()
    if ext not in IMPORTERS:
        raise ValueError(
            "can't import %s: expected one of %s" % (path, sorted(IMPORTERS))
        )
    if not os.path.isfile(path):
        raise FileNotFoundError(path)
    before = set(bpy.data.objects[:])
    result = IMPORTERS[ext](os.path.abspath(path), merge_vertices)
    new = [o for o in bpy.data.objects[:] if o not in before]
    if "FINISHED" not in result or not new:
        raise RuntimeError(
            "importing %s gave %s and %d objects" % (path, result, len(new))
        )
    return new


def load(path):
    """Opens a .blend, or imports any other model into a fresh empty scene."""
    if path.lower().endswith(".blend"):
        bpy.ops.wm.open_mainfile(filepath=os.path.abspath(path))
    else:
        reset()
        import_file(path)


def save(path):
    """Saves the open file as path (folders made), with relative paths for external files."""
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(path), relative_remap=True)


def save_copy(path):
    """Saves a copy of the open file to path, leaving the open file's own path alone."""
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(path), copy=True)


# --- Ownership and the SRC collection -----------------------------------------------------------


def own(tag, *ids):
    """Tags datablocks as made by build tag, so clear_owned(tag) removes them; returns the first."""
    for block in ids:
        block[OWNER] = tag
    return ids[0] if ids else None


def clear_owned(tag):
    """Removes every datablock tagged with tag (objects first); returns how many went."""
    gone = 0
    for kind in OWNED_DATA:
        collection = getattr(bpy.data, kind)
        for block in collection[:]:
            if block.get(OWNER) == tag:
                collection.remove(block)
                gone += 1
    return gone


def src_collection():
    """The scene's SRC collection, made if missing: hidden in viewport and render, never edited."""
    scene = bpy.context.scene
    for coll in scene.collection.children[:]:
        if coll.get(SOURCE) == SRC:
            return coll
    coll = bpy.data.collections.new(SRC)
    coll[SOURCE] = SRC
    scene.collection.children.link(coll)
    coll.hide_render = True
    coll.hide_viewport = True
    return coll


def stash(obj, key):
    """Moves obj into SRC as the original for key (e.g. "tripo"), never to be edited; returns it."""
    if source(key) is not None:
        raise ValueError("SRC already holds a source keyed %r" % key)
    coll = src_collection()
    for user in obj.users_collection[:]:
        user.objects.unlink(obj)
    coll.objects.link(obj)
    obj[SOURCE] = key
    return obj


def source(key):
    """The stashed original for key, or None."""
    for obj in src_collection().objects[:]:
        if obj.get(SOURCE) == key:
            return obj
    return None


def working_copy(obj, name, tag=None):
    """A copy of obj (a stashed original, say) with its own mesh, named name, in the scene's
    collection and owned by tag if given: the copy to repair and reduce."""
    copy = obj.copy()
    copy.data = obj.data.copy()
    for key in (SOURCE, OWNER):
        if key in copy:
            del copy[key]
    copy.name = copy.data.name = name
    link(copy)
    if tag:
        own(tag, copy, copy.data)
    return copy


def bone_shapes():
    """The objects the scene's armatures draw their bones as (custom shapes): rig controls, and
    the icosphere Blender's glTF importer adds for every rigged file. Never part of the asset."""
    return {
        bone.custom_shape
        for rig in bpy.context.scene.objects[:]
        if rig.type == "ARMATURE"
        for bone in rig.pose.bones
        if bone.custom_shape is not None
    }


def asset_objects(names=None, types=("MESH",)):
    """The scene's asset objects: those named (all must exist), else every object of types that
    is neither in SRC nor a bone's custom shape."""
    scene = bpy.context.scene
    if names:
        missing = [n for n in names if scene.objects.get(n) is None]
        if missing:
            raise KeyError("no object named %s in the scene" % ", ".join(missing))
        return [scene.objects[n] for n in names]
    aside = {*src_collection().all_objects, *bone_shapes()}
    return [o for o in scene.objects[:] if o.type in types and o not in aside]


def link(obj, collection=None):
    """Links obj into collection (the scene's own by default); returns obj."""
    (collection or bpy.context.scene.collection).objects.link(obj)
    return obj


def remove(objects):
    """Deletes objects and any mesh they leave without users."""
    for obj in objects[:]:
        data = obj.data
        bpy.data.objects.remove(obj)
        if isinstance(data, bpy.types.Mesh) and data.users == 0:
            bpy.data.meshes.remove(data)


# --- Operators, modes, evaluation ---------------------------------------------------------------


def select(objects, active=None):
    """Unhides objects, selects exactly them and makes active (or the first) active."""
    layer = bpy.context.view_layer
    # Objects linked since the last update aren't in layer.objects until it syncs.
    layer.update()
    for obj in layer.objects[:]:
        obj.select_set(False)
    for obj in objects:
        if layer.objects.get(obj.name) != obj:
            raise RuntimeError(
                "%s isn't in the view layer, so it can't be selected" % obj.name
            )
        obj.hide_viewport = False
        obj.hide_set(False)
        obj.select_set(True)
    layer.objects.active = active or objects[0]
    chosen = set(bpy.context.selected_objects)
    if chosen != set(objects):
        raise RuntimeError(
            "selection is %s, wanted %s"
            % (sorted(o.name for o in chosen), sorted(o.name for o in objects))
        )


def operator(op, objects, active=None, **kwargs):
    """Runs operator op on objects (active the first unless given) through temp_override, with
    kwargs it doesn't know dropped; raises if it can't run or doesn't finish."""
    active = active or objects[0]
    known = op.get_rna_type().properties.keys()
    args = {k: v for k, v in kwargs.items() if k in known}
    with bpy.context.temp_override(
        object=active,
        active_object=active,
        selected_objects=list(objects),
        selected_editable_objects=list(objects),
    ):
        if not op.poll():
            raise RuntimeError(
                "%s can't run on %s (poll failed)" % (op.idname_py(), active.name)
            )
        result = op(**args)
    if "FINISHED" not in result:
        raise RuntimeError(
            "%s on %s returned %s" % (op.idname_py(), active.name, result)
        )
    return result


@contextlib.contextmanager
def edit_mode(obj):
    """Puts obj alone in edit mode with everything selected, and back to object mode after."""
    select([obj])
    operator(bpy.ops.object.mode_set, [obj], mode="EDIT")
    try:
        bpy.ops.mesh.select_all(action="SELECT")
        yield obj
    finally:
        operator(bpy.ops.object.mode_set, [obj], mode="OBJECT")


@contextlib.contextmanager
def evaluated(obj):
    """Yields obj's evaluated mesh (modifiers applied, object space), freed after."""
    bpy.context.view_layer.update()
    ev = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh = ev.to_mesh()
    try:
        yield mesh
    finally:
        ev.to_mesh_clear()


def triangles(obj, evaluated_mesh=True):
    """obj's triangle count, after its modifiers unless evaluated_mesh is False."""
    if not evaluated_mesh:
        return sum(len(p.vertices) - 2 for p in obj.data.polygons)
    with evaluated(obj) as mesh:
        return sum(len(p.vertices) - 2 for p in mesh.polygons)


def world_points(obj):
    """obj's evaluated vertex positions in world space, as an (n, 3) array."""
    with evaluated(obj) as mesh:
        co = np.empty(len(mesh.vertices) * 3, np.float64)
        mesh.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    m = np.array(obj.matrix_world)
    return co @ m[:3, :3].T + m[:3, 3]


def bounds(objects):
    """The world bounding box of objects' evaluated meshes as (low, high) Vectors."""
    pts = [world_points(o) for o in objects if o.type == "MESH"]
    pts = (
        np.concatenate([p for p in pts if len(p)])
        if any(len(p) for p in pts)
        else np.zeros((1, 3))
    )
    return Vector(pts.min(axis=0)), Vector(pts.max(axis=0))


def apply_modifiers(obj):
    """Bakes obj's modifier stack into its mesh (without operators) and removes the modifiers."""
    if not obj.modifiers:
        return obj
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    mesh = bpy.data.meshes.new_from_object(
        obj.evaluated_get(depsgraph), preserve_all_data_layers=True, depsgraph=depsgraph
    )
    old = obj.data
    obj.modifiers.clear()
    obj.data = mesh
    mesh.name = old.name
    if old.users == 0:
        bpy.data.meshes.remove(old)
    return obj


def apply_transforms(obj):
    """Bakes obj's world transform into its mesh, clearing its parent, so it sits at identity."""
    bpy.context.view_layer.update()
    world = obj.matrix_world.copy()
    if obj.data.users > 1:
        obj.data = obj.data.copy()
    obj.parent = None
    obj.data.transform(world)
    if world.determinant() < 0:
        obj.data.flip_normals()
    obj.matrix_world = Matrix.Identity(4)
    for child in obj.children[:]:
        child.matrix_parent_inverse = world @ child.matrix_parent_inverse
    obj.data.update()
    bpy.context.view_layer.update()
    return obj
