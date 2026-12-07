"""Review sheets: renders objects from fixed views in several modes (material, clay, wireframe
over clay, UV checker, silhouette) and tiles them into one PNG with numpy. EEVEE first, Cycles
at low samples if EEVEE can't render here.
"""

import math
import os
import shutil
import tempfile

import bpy
import numpy as np
from mathutils import Matrix, Vector

from . import materials, scene
from .tiles import GAP, compose, fit, label, load_pixels, save_canvas

# Direction from the object to the camera, and whether the view is orthographic. Names are the
# subject's own sides, as a turnaround's and Tripo's are: it faces -Y with +Z up, so its own left
# is +X ("left" looks at it from +X, Blender's Right view) and 3q_front sees its front and left.
VIEWS = {
    "front": ((0, -1, 0), True),
    "back": ((0, 1, 0), True),
    "left": ((1, 0, 0), True),
    "right": ((-1, 0, 0), True),
    "3q_front": ((1, -1, 0.6), False),
    "3q_back": ((-1, 1, 0.6), False),
    "top": ((0, 0, 1), True),
    "low": ((0.5, -1, -0.35), False),
}
MODES = ("material", "clay", "wireframe", "uv", "silhouette")
FILL = 0.9  # share of the tile the object's projected bounds span
FOCUS_VIEWS = (
    "front",
    "left",
    "top",
    "3q_front",
    "3q_back",
)  # close-up columns by default
FOCUS_RADIUS = (
    0.1  # a close-up of a point spans this share of the asset's diagonal either side
)
FOCUS_SHARE = 0.35  # a named region is the outer share of the bounds on its side
FOCUS_MAX = 6  # close-ups made from an audit report at most
SIDES = {
    "left": (0, 1),
    "right": (0, -1),
    "front": (1, -1),
    "back": (1, 1),
    "bottom": (2, -1),
    "top": (2, 1),
}  # name: (axis, side); the subject's own sides, as in VIEWS


def _aim(obj, direction):
    """Rotates obj so its -Z looks against direction (from the target to obj), +Y kept up."""
    look = -Vector(direction).normalized()
    hint = Vector((0, 1, 0)) if abs(look.z) > 0.99 else Vector((0, 0, 1))
    right = look.cross(hint).normalized()
    up = right.cross(look)
    obj.rotation_euler = Matrix((right, up, -look)).transposed().to_euler()


class Rig:
    """The temporary camera, lights, world and render copies of objects for a sheet; cleanup()
    removes them and restores the scene's render settings and visibility."""

    def __init__(self, objects, tile):
        self.sc = bpy.context.scene
        self.tile = tile
        self.made = []
        self.saved = {
            "world": self.sc.world,
            "camera": self.sc.camera,
            "engine": self.sc.render.engine,
            "hidden": {o: o.hide_render for o in self.sc.objects[:]},
        }
        for obj in self.sc.objects[:]:
            obj.hide_render = True
        self.lo, self.hi = scene.bounds(objects)
        points = np.concatenate(
            [scene.world_points(o) for o in objects if o.type == "MESH"]
        )
        self.points = points[:: max(1, len(points) // 20000)]
        self.copies = [
            self._keep(scene.link(o.copy())) for o in objects if o.type == "MESH"
        ]
        self.wire = self._wire(objects)
        lens = self._keep(bpy.data.cameras.new("sheet_cam"))
        self.cam = self._keep(scene.link(bpy.data.objects.new("sheet_cam", lens)))
        self.sc.camera = self.cam
        self.lights = [self._sun((-1, -1.5, 2), 3.0), self._sun((1.2, 1.5, 1), 1.5)]
        self.world = self._keep(bpy.data.worlds.new("sheet_world"))
        self.sc.world = self.world
        self.mats = {m: self._keep(self._material(m)) for m in MODES[1:]}
        self._settings()

    def _keep(self, block):
        self.made.append(block)
        return block

    def _sun(self, direction, strength):
        light = self._keep(bpy.data.lights.new("sheet_sun", "SUN"))
        light.energy = strength
        obj = self._keep(scene.link(bpy.data.objects.new("sheet_sun", light)))
        _aim(obj, direction)
        return obj

    def _wire(self, objects):
        diag = (self.hi - self.lo).length or 1.0
        wires = []
        for obj in [o for o in objects if o.type == "MESH"]:
            wire = self._keep(scene.link(obj.copy()))
            mod = wire.modifiers.new("sheet_wire", "WIREFRAME")
            mod.thickness = 1.5 * diag / self.tile
            mod.use_even_offset = False
            wires.append(wire)
        return wires

    def wire_span(self, span):
        """Scales the wires' thickness to a frame span (m) wide, as the sheet's are to the bounds."""
        for wire in self.wire:
            wire.modifiers["sheet_wire"].thickness = 1.5 * span / self.tile

    def _material(self, mode):
        mat = {
            "clay": lambda: materials.principled("sheet_clay", "#a8a8a8", 0.0, 0.85),
            "wireframe": lambda: materials.principled(
                "sheet_wire", "#141414", 0.0, 0.9
            ),
            "uv": lambda: materials.principled("sheet_uv", "#ffffff", 0.0, 0.9),
            "silhouette": lambda: materials.principled(
                "sheet_black", "#000000", 0.0, 1.0
            ),
        }[mode]()
        mat.use_backface_culling = False
        bsdf = materials.require(mat.node_tree, "BSDF_PRINCIPLED")
        if mode == "uv":
            grid = self._keep(bpy.data.images.new("sheet_uv_grid", 1024, 1024))
            grid.generated_type = "COLOR_GRID"
            tex = mat.node_tree.nodes.new("ShaderNodeTexImage")
            tex.image = grid
            mat.node_tree.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        if mode == "silhouette":
            bsdf.inputs["Specular IOR Level"].default_value = 0.0
        return mat

    def _settings(self):
        r = self.sc.render
        r.resolution_x = r.resolution_y = self.tile
        r.resolution_percentage = 100
        r.film_transparent = False
        r.image_settings.file_format = "PNG"
        r.image_settings.color_mode = "RGB"
        try:
            self.sc.view_settings.view_transform = "Standard"
        except TypeError as error:
            print(
                "sheet: keeping view transform %s (%s)"
                % (self.sc.view_settings.view_transform, error)
            )
        self.sc.view_settings.look = "None"
        self.engine = use_engine(self.sc, "BLENDER_EEVEE")

    def mode(self, mode):
        """Shows the copies (and wire overlay) dressed for mode, and sets the world for it."""
        dress = (
            self.mats["clay" if mode == "wireframe" else mode]
            if mode != "material"
            else None
        )
        for copy in self.copies:
            copy.hide_render = False
            for slot in copy.material_slots:
                slot.link = "DATA" if dress is None else "OBJECT"
                if dress is not None:
                    slot.material = dress
        for wire in self.wire:
            wire.hide_render = mode != "wireframe"
            for slot in wire.material_slots:
                slot.link = "OBJECT"
                slot.material = self.mats["wireframe"]
        background = materials.require(self.world.node_tree, "BACKGROUND")
        white = mode == "silhouette"
        background.inputs["Color"].default_value = (
            (1, 1, 1, 1) if white else (0.3, 0.3, 0.3, 1)
        )
        background.inputs["Strength"].default_value = 1.0
        for light in self.lights:
            light.hide_render = white

    def view(self, name):
        """Points the camera at the objects from view name, so their projected vertices span
        FILL of the tile, centred (orthographic by offset, perspective by lens shift)."""
        direction, ortho = VIEWS[name]
        cam = self.cam.data
        _aim(self.cam, direction)
        bpy.context.view_layer.update()
        rot = np.array(self.cam.matrix_world.to_3x3())
        # Vertices in camera axes (right, up, towards the camera), about the bounds' centre.
        centre = np.array((self.lo + self.hi) / 2)
        local = (self.points - centre) @ rot
        radius = max(float(np.abs(local).max()), 1e-4)
        cam.shift_x = cam.shift_y = 0.0
        offset = np.zeros(3)
        if ortho:
            cam.type = "ORTHO"
            lo, hi = local.min(axis=0), local.max(axis=0)
            cam.ortho_scale = max(float((hi - lo)[:2].max()), 1e-4) / FILL
            offset = rot[:, 0] * (lo[0] + hi[0]) / 2 + rot[:, 1] * (lo[1] + hi[1]) / 2
            distance = radius * 3
        else:
            cam.type = "PERSP"
            cam.angle = math.radians(30)
            distance, (cam.shift_x, cam.shift_y) = _perspective(
                local, math.tan(cam.angle / 2)
            )
        cam.clip_start = distance * 0.01
        cam.clip_end = distance + radius * 4
        self.cam.location = (
            Vector(centre + offset) + Vector(direction).normalized() * distance
        )

    def focus(self, name, centre, radius):
        """Points the camera at centre from view name so a sphere of radius m fills FILL of the
        tile: perspective views come in to it, orthographic ones (set outside the asset) zoom."""
        direction, ortho = VIEWS[name]
        cam = self.cam.data
        _aim(self.cam, direction)
        cam.shift_x = cam.shift_y = 0.0
        unit = Vector(direction).normalized()
        if ortho:
            cam.type = "ORTHO"
            cam.ortho_scale = 2 * radius / FILL
            distance = (self.hi - self.lo).length + 2 * radius
        else:
            cam.type = "PERSP"
            cam.angle = math.radians(30)
            distance = radius / FILL / math.tan(cam.angle / 2)
        cam.clip_start = max(distance * 0.01, 1e-4)
        cam.clip_end = distance + (self.hi - self.lo).length * 2
        self.cam.location = Vector(centre) + unit * distance

    def render(self, path):
        """Renders the current mode and view; returns the tile as an (h, w, 3) top-down array."""
        self.sc.render.filepath = path
        try:
            bpy.ops.render.render(write_still=True)
        except RuntimeError as error:
            if self.engine == "CYCLES":
                raise
            print(
                "sheet: %s failed (%s); falling back to Cycles" % (self.engine, error)
            )
            self.engine = use_engine(self.sc, "CYCLES")
            bpy.ops.render.render(write_still=True)
        return load_pixels(path)

    def cleanup(self):
        """Removes everything the rig made and restores the scene."""
        self.sc.world = self.saved["world"]
        self.sc.camera = self.saved["camera"]
        for block in reversed(self.made):
            getattr(bpy.data, _collection_of(block)).remove(block)
        for obj, hidden in self.saved["hidden"].items():
            obj.hide_render = hidden
        self.sc.render.engine = self.saved["engine"]


def _collection_of(block):
    """The bpy.data collection name that holds block."""
    for kind, name in (
        (bpy.types.Object, "objects"),
        (bpy.types.Camera, "cameras"),
        (bpy.types.Light, "lights"),
        (bpy.types.World, "worlds"),
        (bpy.types.Material, "materials"),
        (bpy.types.Image, "images"),
    ):
        if isinstance(block, kind):
            return name
    raise TypeError("sheet made an unexpected %s" % type(block).__name__)


def _perspective(local, tan_half):
    """The camera distance at which points (camera axes, about the aim point) span FILL of a
    square frame, found by bisection, and the lens shift (x, y) that centres them."""

    def spans(d):
        depth = d - local[:, 2]
        u, v = local[:, 0] / (depth * tan_half), local[:, 1] / (depth * tan_half)
        return u.min(), u.max(), v.min(), v.max()

    near = float(local[:, 2].max()) + 1e-6
    lo, hi = near, near + 1e4 * max(float(np.abs(local).max()), 1e-4)
    for _ in range(60):
        d = (lo + hi) / 2
        u0, u1, v0, v1 = spans(d)
        lo, hi = (d, hi) if max(u1 - u0, v1 - v0) / 2 > FILL else (lo, d)
    u0, u1, v0, v1 = spans(hi)
    # Blender's shift is a fraction of the frame width, which spans 2 in these units.
    return hi, ((u0 + u1) / 4, (v0 + v1) / 4)


def use_engine(sc, engine):
    """Sets sc's render engine to engine (EEVEE or Cycles at low samples); falls back to Cycles
    when the engine id isn't known here. Returns the engine set."""
    try:
        sc.render.engine = engine
    except TypeError as error:
        print("sheet: no %s here (%s); using Cycles" % (engine, error))
        engine = sc.render.engine = "CYCLES"
    if engine == "CYCLES":
        sc.cycles.device = "CPU"
        sc.cycles.samples = 16
        sc.cycles.use_denoising = False
    else:
        sc.eevee.taa_render_samples = 16
    return engine


def sheet(
    objects,
    out_path,
    views=tuple(VIEWS),
    modes=("material", "clay", "wireframe"),
    width=1600,
    reference=None,
):
    """Renders objects in each mode (a row) from each view (a column), tiles them into a PNG
    width px wide at out_path, a reference image's row first if given. Returns {path, engine,
    tile_px, order (row descriptions), blank_tiles (mode/view tiles of one flat colour)}. Each
    tile is labelled with its view, a row's first also with its mode."""
    bad = [v for v in views if v not in VIEWS] + [m for m in modes if m not in MODES]
    if bad:
        raise ValueError(
            "unknown views/modes %s; views %s, modes %s"
            % (bad, list(VIEWS), list(MODES))
        )
    tile = max(32, (width - GAP * (len(views) - 1)) // len(views))
    folder = tempfile.mkdtemp(prefix="blendkit_sheet_")
    rig = Rig(objects, tile)
    rows, order, blank = [], [], []
    try:
        for mode in modes:
            rig.mode(mode)
            row = []
            for view in views:
                rig.view(view)
                row.append(rig.render(os.path.join(folder, "%s_%s.png" % (mode, view))))
                if row[-1].std() < 1e-3:
                    blank.append("%s/%s" % (mode, view))
                label(
                    row[-1],
                    [mode, view] if len(row) == 1 else [view],
                    2 if tile >= 160 else 1,
                )
            rows.append(row)
            order.append("%s: %s" % (mode, ", ".join(views)))
    finally:
        rig.cleanup()
        shutil.rmtree(folder, ignore_errors=True)
    if reference:
        rows.insert(0, [fit(load_pixels(os.path.abspath(reference)), width, 2 * tile)])
        order.insert(0, "reference: %s" % os.path.basename(reference))
    save_canvas(compose(rows, width), out_path)
    return {
        "path": out_path,
        "engine": rig.engine,
        "tile_px": tile,
        "order": order,
        "blank_tiles": blank,
    }


def region(spec, lo, hi):
    """A focus {name, centre [x, y, z], radius} from spec, within the bounds lo..hi (world, m).
    spec is a named region: sides joined by "-" among the subject's own left (+X), right (-X),
    front (-Y), back (+Y), bottom, top (the outer FOCUS_SHARE of the bounds on each named side; the rest of the axes
    whole; "top-front-left" is a corner) or "centre"; or "x,y,z" (a point, FOCUS_RADIUS of the
    diagonal around it); or "x0,y0,z0,x1,y1,z1" (a box, world metres)."""
    lo, hi = Vector(lo), Vector(hi)
    diag = max((hi - lo).length, 1e-6)
    try:
        nums = [float(t) for t in spec.split(",")]
    except ValueError:
        nums = None
    if nums is not None:
        if len(nums) == 3:
            return {
                "name": spec,
                "centre": [round(n, 4) for n in nums],
                "radius": FOCUS_RADIUS * diag,
            }
        if len(nums) == 6:
            a, b = Vector(nums[:3]), Vector(nums[3:])
            lo, hi = Vector(map(min, a, b)), Vector(map(max, a, b))
        else:
            raise ValueError("focus %r: give x,y,z or x0,y0,z0,x1,y1,z1" % spec)
    else:
        box_lo, box_hi = lo.copy(), hi.copy()
        for side in spec.lower().split("-"):
            if side == "centre":
                for k in range(3):
                    box_lo[k], box_hi[k] = (
                        (lo[k] * 2 + hi[k]) / 3,
                        (lo[k] + hi[k] * 2) / 3,
                    )
            elif side in SIDES:
                k, sign = SIDES[side]
                width = (hi[k] - lo[k]) * FOCUS_SHARE
                if sign < 0:
                    box_hi[k] = lo[k] + width
                else:
                    box_lo[k] = hi[k] - width
            else:
                raise ValueError(
                    "focus %r: unknown part %r; use %s, centre, x,y,z or a box"
                    % (spec, side, ", ".join(SIDES))
                )
        lo, hi = box_lo, box_hi
    return {
        "name": spec,
        "centre": [round(float(c), 4) for c in (lo + hi) / 2],
        "radius": max((hi - lo).length / 2, 1e-3),
    }


def focuses_from_audit(report, limit=FOCUS_MAX):
    """Focuses [{name, centre, radius}] for the locations of the failing gates in an audit
    report (dict, as blender-cli audit --json writes it): the worst of each gate first, then the next of
    each, up to limit. The radius is FOCUS_RADIUS of the asset's diagonal."""
    radius = FOCUS_RADIUS * max(
        math.dist((0, 0, 0), report.get("dimensions_m", (1, 1, 1))), 1e-6
    )
    gates = [g for g in report["gates"] if not g["ok"] and g.get("locations")]
    out = []
    for rank in range(max((len(g["locations"]) for g in gates), default=0)):
        for g in gates:
            if rank < len(g["locations"]):
                out.append(
                    {
                        "name": g["gate"],
                        "centre": list(g["locations"][rank]),
                        "radius": radius,
                    }
                )
    return out[:limit]


def focus_sheets(
    objects,
    out_path,
    focuses,
    views=FOCUS_VIEWS,
    modes=("material", "clay", "wireframe"),
    width=1600,
):
    """Renders a close-up sheet per focus ({name, centre, radius}, as region() or
    focuses_from_audit() give): modes as rows, views as columns, like sheet(). The sheets are
    out_path's name with _focus1, _focus2... before the extension. Returns a list of sheet()'s
    result dicts, each with the focus added."""
    bad = [v for v in views if v not in VIEWS] + [m for m in modes if m not in MODES]
    if bad:
        raise ValueError(
            "unknown views/modes %s; views %s, modes %s"
            % (bad, list(VIEWS), list(MODES))
        )
    tile = max(32, (width - GAP * (len(views) - 1)) // len(views))
    stem, ext = os.path.splitext(out_path)
    folder = tempfile.mkdtemp(prefix="blendkit_focus_")
    rig = Rig(objects, tile)
    results = []
    try:
        for n, focus in enumerate(focuses, 1):
            rig.wire_span(2 * focus["radius"])
            rows, order, blank = [], [], []
            for mode in modes:
                rig.mode(mode)
                row = []
                for view in views:
                    rig.focus(view, focus["centre"], focus["radius"])
                    row.append(
                        rig.render(
                            os.path.join(folder, "%d_%s_%s.png" % (n, mode, view))
                        )
                    )
                    if row[-1].std() < 1e-3:
                        blank.append("%s/%s" % (mode, view))
                    label(
                        row[-1],
                        [mode, view] if len(row) == 1 else [view],
                        2 if tile >= 160 else 1,
                    )
                rows.append(row)
                order.append("%s: %s" % (mode, ", ".join(views)))
            path = "%s_focus%d%s" % (stem, n, ext)
            save_canvas(compose(rows, width), path)
            results.append(
                {
                    "path": path,
                    "engine": rig.engine,
                    "tile_px": tile,
                    "order": order,
                    "blank_tiles": blank,
                    "focus": focus,
                }
            )
    finally:
        rig.cleanup()
        shutil.rmtree(folder, ignore_errors=True)
    return results
