"""blender-cli selftest: prove blendkit works on this machine's Blender. See --help."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from blendkit import cli

HELP = """\
Builds known meshes, breaks them in known ways and asserts the audit flags exactly those breaks;
repairs each and asserts the audit is clean, and that ground_z holds the bottom of a standing box
and the top of a hung one (--pivot top) at z 0. Breaks the audit can only find (a folded face, a
surface through itself, a black or a transparent texture patch, a lopsided box under
--symmetric) must fail exactly their gate and report a location near the break. Then bakes a high
sphere onto a low one and checks the images aren't black, exports and re-imports a GLB (and a
rig crouched by its action, which must measure at rest; a standing and a hung box under each
pivot), checks a rigged GLB's asset leaves out its bones' custom shape, checks repair keeps a
fold's and an open dish's winding and turns an inside-out copy, unfolds a decimated thin plate's folds and crossings to a clean audit (and refuses a tube through the
body), normalizes an import, checks an
unmeasured coplanar_overlaps reads SKIP, reduces a mesh both ways (decimating a shuffled copy in a
second Blender to the same element order), remeshes past QuadriFlow's
short-edge refusal, checks the sheet views and focus sides are named as a turnaround names them, renders a small sheet and a close-up (--focus) sheet. Prints PASS/FAIL per check; exits 1 if any fail.

examples:
  blender-cli selftest
  blender-cli selftest --keep /tmp/blendkit-selftest   # keep the GLB, bakes and sheet
"""


STATE = {}  # the outputs folder, base()'s file, and objects one test hands to the next


def base():
    """A clean bevelled box: Principled material with culling, UVs, origin at its foot. Built once,
    since unwrapping it is most of its cost, then loaded from its file in the outputs."""
    import bpy
    from blendkit import scene

    if "base" not in STATE:
        path = os.path.join(STATE["out"], "base.blend")
        # Saved whole: bpy.data.libraries.write leaves the file's colour space unset, on some machines
        # to values that load every colour as NaN
        _build_base()
        scene.save(path)
        STATE["base"] = path
    scene.reset()
    with bpy.data.libraries.load(STATE["base"]) as (_, loaded):
        loaded.objects = ["crate"]
    return scene.link(bpy.data.objects["crate"])


def _build_base():
    """The clean bevelled box base() gives, built in an empty scene."""
    from blendkit import materials, scene, shapes, uv

    scene.reset()
    mat = materials.principled("selftest_paint", "#6a8f8a", 0.0, 0.5)
    part = shapes.Part("crate", [mat])
    part.take(shapes.box((1.0, 0.8, 0.6), (0.0, 0.0, 0.3), bevel=0.03), mat)
    obj = part.build()
    uv.unwrap(obj, 512)
    return obj


def _edit(obj, change):
    import bmesh

    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.faces.ensure_lookup_table()
    change(bm)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()


def breaks():
    """(name, break, expected failing gates, repair) for each known defect."""
    import bmesh
    import bpy
    from blendkit import materials, repair, scene
    from mathutils import Matrix

    made = {}

    def rough_srgb(obj):
        """Feeds Roughness from an sRGB image."""
        mat = obj.data.materials[0]
        tex = mat.node_tree.nodes.new("ShaderNodeTexImage")
        tex.image = made["image"] = bpy.data.images.new("selftest_rough", 16, 16)
        bsdf = materials.require(mat.node_tree, "BSDF_PRINCIPLED")
        mat.node_tree.links.new(tex.outputs["Color"], bsdf.inputs["Roughness"])

    def fix_rough(obj):
        """Sets that image Non-Color."""
        made["image"].colorspace_settings.name = materials.DATA

    def fix_mesh(obj):
        """Runs the mesh repair."""
        repair.repair(obj)

    return [
        (
            "doubled verts",
            lambda o: _edit(o, lambda bm: bmesh.ops.split(bm, geom=[bm.faces[0]])),
            {"doubled_verts"},
            fix_mesh,
        ),
        (
            "flipped face",
            lambda o: _edit(o, lambda bm: bm.faces[0].normal_flip()),
            {"inconsistent_normals"},
            fix_mesh,
        ),
        (
            "loose vert",
            lambda o: _edit(o, lambda bm: bm.verts.new((0.0, 0.0, 0.3))),
            {"loose"},
            fix_mesh,
        ),
        (
            "crumb",
            lambda o: _edit(
                o,
                lambda bm: bmesh.ops.create_cube(
                    bm, size=0.01, matrix=Matrix.Translation((0.0, 0.0, 0.3))
                ),
            ),
            {"crumbs"},
            fix_mesh,
        ),
        (
            "unapplied scale",
            lambda o: setattr(o, "scale", (1.5, 1.5, 1.5)),
            {"transforms"},
            scene.apply_transforms,
        ),
        ("sRGB roughness map", rough_srgb, {"colour_spaces"}, fix_rough),
        (
            "empty slot",
            lambda o: o.data.materials.append(None),
            {"empty_slots"},
            materials.remove_empty_slots,
        ),
    ]


def failing(obj, **options):
    """The names of the audit gates obj fails (audit options passed on)."""
    from blendkit import audit

    return {g["gate"] for g in audit.audit([obj], **options)["gates"] if not g["ok"]}


def test_audit():
    """The clean box passes every gate, with a clean texture and --symmetric too."""
    from blendkit import audit

    found = failing(base())
    assert not found, "the clean box fails %s" % sorted(found)
    obj = base()
    texture(obj)
    report = audit.audit([obj], symmetric=True)
    found = {g["gate"] for g in report["gates"] if not g["ok"]}
    assert not found, "the clean textured box fails %s" % sorted(found)
    gates = {g["gate"]: g for g in report["gates"]}
    for name in ("folds", "self_intersections", "texture_coverage", "symmetry"):
        assert name in gates, "no %s gate" % name
    assert gates["texture_coverage"]["value"] == 0.0, (
        "texture: %s" % gates["texture_coverage"]
    )
    return (
        "clean box passes every gate; textured and --symmetric too (symmetry max %s m)"
        % (gates["symmetry"]["value"])
    )


def hung():
    """The clean box moved down to hang from its origin: its top at z 0, as a fixture hung from
    its ceiling mount."""
    from mathutils import Matrix

    obj = base()
    obj.data.transform(Matrix.Translation((0.0, 0.0, -0.6)))
    obj.data.update()
    return obj


def test_pivot():
    """ground_z holds the lowest point at z 0 by default and the highest with pivot "top"."""
    found = {
        (name, pivot): "ground_z" in failing(make(), pivot=pivot)
        for name, make in (("standing", base), ("hung", hung))
        for pivot in ("bottom", "top")
    }
    want = {
        ("standing", "bottom"): False,
        ("standing", "top"): True,
        ("hung", "bottom"): True,
        ("hung", "top"): False,
    }
    assert found == want, "ground_z fails %s, wanted %s" % (found, want)
    return "standing box passes bottom only, hung box top only"


def texture(obj, patch=None):
    """Feeds obj's material's Base Color from a 64 px grey image, its lower-left quarter
    black or transparent when patch is "black" or "blank"."""
    import bpy
    import numpy as np
    from blendkit import materials

    image = bpy.data.images.new("selftest_base", 64, 64, alpha=True)
    mat = obj.data.materials[0]
    tex = materials.image_node(
        mat, image, True
    )  # first: setting the colour space wipes pixels
    px = np.full((64, 64, 4), 0.5, np.float32)
    px[..., 3] = 1.0
    if patch == "black":
        px[:32, :32, :3] = 0.0
    elif patch == "blank":
        px[:32, :32, 3] = 0.0
    image.pixels.foreach_set(px.ravel())
    bsdf = materials.require(mat.node_tree, "BSDF_PRINCIPLED")
    mat.node_tree.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])


def _poke_top(obj, to):
    """Pokes the box's top face and moves the new centre vertex to world point to."""
    import bmesh

    def change(bm):
        top = max(bm.faces, key=lambda f: (f.normal.z > 0.99, f.calc_area()))
        centre = bmesh.ops.poke(bm, faces=[top])["verts"][0]
        centre.co = to

    _edit(obj, change)


def defect_breaks():
    """(name, break, the one gate it must fail, audit options, where the break is) for each
    defect only the audit finds."""

    def lopsided(obj):
        """Pushes the +x half of the box 2 cm further out."""

        def change(bm):
            for v in bm.verts:
                if v.co.x > 0:
                    v.co.x += 0.02

        _edit(obj, change)

    return [
        (
            "fold",
            lambda o: _poke_top(o, (0.0, 0.45, 0.61)),
            "folds",
            {},
            (0.0, 0.4, 0.6, 0.35),
        ),
        (
            "self-intersection",
            lambda o: _poke_top(o, (0.0, 0.5, 0.3)),
            "self_intersections",
            {},
            (0.0, 0.4, 0.4, 0.35),
        ),
        (
            "black texture patch",
            lambda o: texture(o, "black"),
            "texture_coverage",
            {},
            None,
        ),
        (
            "blank texture patch",
            lambda o: texture(o, "blank"),
            "texture_coverage",
            {},
            None,
        ),
        ("asymmetry", lopsided, "symmetry", {"symmetric": True}, (0.5, 0.0, 0.3, 0.55)),
    ]


def make_defect(name, broken, gate, options, near):
    """A test that breaks the box one way and checks the audit fails exactly gate, with a
    location within near's last number (m) of near's x, y, z when near is given."""

    def test():
        """Breaks and audits."""
        from blendkit import audit

        obj = base()
        broken(obj)
        report = audit.audit([obj], **options)
        found = {g["gate"] for g in report["gates"] if not g["ok"]}
        assert found == {gate}, "flagged %s, expected %s" % (sorted(found), gate)
        hit = next(g for g in report["gates"] if g["gate"] == gate)
        assert hit["locations"], "%s gave no locations" % gate
        if near:
            gap = min(
                sum((a - b) ** 2 for a, b in zip(at, near[:3], strict=True)) ** 0.5
                for at in hit["locations"]
            )
            assert gap < near[3], "%s locations %s are %.2f m from the break" % (
                gate,
                hit["locations"],
                gap,
            )
        return "flagged %s = %s %s at %s" % (
            gate,
            hit["value"],
            hit["unit"],
            hit["locations"][0],
        )

    test.__name__ = name
    return test


def make_break(name, broken, expected, fix):
    """A test that breaks the box one way and checks the audit flags exactly that."""

    def test():
        """Breaks, audits, repairs and audits again."""
        obj = base()
        broken(obj)
        found = failing(obj)
        assert found == expected, "flagged %s, expected %s" % (
            sorted(found),
            sorted(expected),
        )
        fix(obj)
        left = failing(obj)
        assert not left, "after repair still fails %s" % sorted(left)
        return "flagged %s; clean after repair" % ", ".join(sorted(expected))

    test.__name__ = name
    return test


def sphere(name, segments, rings, mat):
    """A smooth sphere of radius 0.5 standing on z 0, with mat."""
    import bpy
    from blendkit import scene, shapes

    me = bpy.data.meshes.new(name)
    bm = shapes.ball(0.5, 0.5, segments, rings)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat)
    for poly in me.polygons:
        poly.use_smooth = True
    return scene.link(bpy.data.objects.new(name, me))


def _winding_soup(name, inside_out=False):
    """A Tripo-like soup, every face wound outward: an open-topped cup with a flap folded down
    over its +X wall from the rim (welding makes the rim a seam the two wind the same way
    along), and a closed cube driven through the cup. inside_out reverses every face."""
    import bmesh
    import bpy
    from blendkit import scene
    from mathutils import Matrix, Vector

    bm = bmesh.new()
    cup = bmesh.ops.create_cube(bm, size=1.0)["verts"]
    top = [f for f in bm.faces if all(v in cup for v in f.verts) and f.normal.z > 0.5]
    bmesh.ops.delete(bm, geom=top, context="FACES_ONLY")
    corners = [(0.5, -0.5, 0.5), (0.7, -0.5, -0.3), (0.7, 0.5, -0.3), (0.5, 0.5, 0.5)]
    flap = bm.faces.new([bm.verts.new(c) for c in corners])
    flap.normal_update()
    if flap.normal.x < 0:
        flap.normal_flip()
    bmesh.ops.create_cube(
        bm, size=0.6, matrix=Matrix.Translation(Vector((0.3, 0.3, 0.3)))
    )
    if inside_out:
        bmesh.ops.reverse_faces(bm, faces=bm.faces[:])
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    return scene.link(bpy.data.objects.new(name, me))


def _dish(name):
    """An open bowl, the lower half of a sphere, wound to face into itself (up, at its centre):
    one winding patch with an open rim, whose facing is the source's to keep."""
    import bmesh
    import bpy
    from blendkit import scene

    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=16, v_segments=8, radius=1.0)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z > 1e-4], context="VERTS")
    bmesh.ops.reverse_faces(bm, faces=bm.faces[:])
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    return scene.link(bpy.data.objects.new(name, me))


def _normals(obj):
    return [p.normal.copy() for p in obj.data.polygons]


def test_repair_winding():
    """repair keeps a correctly wound fold and self-intersecting shells as they are, where
    orient="recalc" turns some inside out; an inside-out copy is turned outward whole."""
    from blendkit import repair, scene

    scene.reset()
    kept = _winding_soup("kept")
    before = _normals(kept)
    report = repair.repair(kept, hole_sides=0)
    turned = sum(1 for a, b in zip(before, _normals(kept), strict=True) if a.dot(b) < 0)
    assert report["flipped_faces"] == 0 and not turned, "repair turned %d faces: %s" % (
        turned,
        repair.summary(report),
    )
    recalc = repair.repair(_winding_soup("recalc"), hole_sides=0, orient="recalc")
    assert recalc["flipped_faces"], "recalc kept the fold: the case no longer tests it"
    flipped = _winding_soup("flipped", inside_out=True)
    faces = len(flipped.data.polygons)
    out = repair.repair(flipped, hole_sides=0)
    assert out["flipped_faces"] == faces, "inside-out copy: %s" % repair.summary(out)
    turned_back = sum(
        1
        for a, b in zip(_normals(kept), _normals(flipped), strict=True)
        if a.dot(b) < 0
    )
    assert not turned_back, "%d faces left inside out" % turned_back
    dish = _dish("dish")
    dish_before = _normals(dish)
    kept_dish = repair.repair(dish, hole_sides=0)
    assert kept_dish["flipped_faces"] == 0 and all(
        a.dot(b) > 0 for a, b in zip(dish_before, _normals(dish), strict=True)
    ), "dish facing into itself turned: %s" % repair.summary(kept_dish)
    return (
        "kept all %d faces (recalc turns %d); inside-out copy turned %d in %d patches"
        % (
            len(before),
            recalc["flipped_faces"],
            out["flipped_faces"],
            out["inward_patches"],
        )
    )


def _bladed_ball(name, half, tube=False):
    """A Tripo-like fault source: a noisy ball standing on z 0 with a thin plate (2 * half m
    thick, 0.3 m long) out of its +X side, one vertex of the plate's +Y sheet pushed through its
    -Y sheet. Decimated, the plate's edge folds and its sheets cross. tube drives a tube in from
    -X and out through +X: crossings too gross to unfold."""
    import bmesh
    import bpy
    from blendkit import materials, order, scene
    from mathutils import noise

    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=96, v_segments=48, radius=0.5)
    for v in bm.verts:
        v.co *= 1.0 + 0.08 * noise.noise(v.co * 6.0)

    def strip(x_min, y, z):
        """The faces whose centres lie past x_min, within y and z of the x axis (z about z0)."""
        out = []
        for f in bm.faces:
            c = f.calc_center_median()
            if c.x > x_min and 0.0 < c.y < y and abs(c.z) < z:
                out.append(f)
        return out

    region = strip(0.3, 0.017, 0.15)
    mid = sum(f.calc_center_median().y for f in region) / len(region)
    rings = []
    for _ in range(3):
        ext = bmesh.ops.extrude_face_region(bm, geom=region)
        bmesh.ops.delete(bm, geom=region, context="FACES_ONLY")
        region = [g for g in ext["geom"] if isinstance(g, bmesh.types.BMFace)]
        ring = {v for f in region for v in f.verts}
        for v in ring:
            v.co.x += 0.1
            v.co.y = mid + (half if v.co.y > mid else -half)
        rings.append(ring)
    sheet = sorted((v.co.z, v.co.x, v.index) for v in rings[1] if v.co.y > mid)
    bm.verts.ensure_lookup_table()
    bm.verts[sheet[len(sheet) // 2][2]].co.y = mid - 3 * half
    if tube:
        patch = [
            f
            for f in bm.faces
            if f.calc_center_median().x < -0.4
            and abs(f.calc_center_median().y) < 0.06
            and abs(f.calc_center_median().z - 0.2) < 0.06
        ]
        ext = bmesh.ops.extrude_face_region(bm, geom=patch)
        bmesh.ops.delete(bm, geom=patch, context="FACES_ONLY")
        for v in {g for g in ext["geom"] if isinstance(g, bmesh.types.BMVert)}:
            v.co.x += 1.1
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    low = min(v.co.z for v in bm.verts)
    bmesh.ops.translate(bm, verts=bm.verts[:], vec=(0.0, 0.0, -low))
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    # extrude numbers its new elements in no fixed order, and decimation breaks ties by index.
    order.by_position(me)
    for poly in me.polygons:
        poly.use_smooth = True
    me.materials.append(materials.principled(name, "#6a8f8a", 0.0, 0.5))
    return scene.link(bpy.data.objects.new(name, me))


def _face_uvs(obj):
    """Gives each of obj's faces a UV cell of its own, all at one scale: UVs that pass the audit,
    without the seconds unwrap takes on a dense mesh."""
    import math

    from mathutils import Vector

    mesh = obj.data
    flat = []
    for poly in mesh.polygons:
        turn = poly.normal.rotation_difference(Vector((0.0, 0.0, 1.0)))
        points = [(turn @ mesh.vertices[v].co).to_2d() for v in poly.vertices]
        low = Vector((min(p.x for p in points), min(p.y for p in points)))
        flat.append([p - low for p in points])
    cell = 1.2 * max(max(p) for points in flat for p in points)
    across = math.ceil(math.sqrt(len(flat)))
    layer = mesh.uv_layers.new(name="UVMap").data
    for n, (poly, points) in enumerate(zip(mesh.polygons, flat, strict=True)):
        corner = Vector((n % across, n // across))
        for loop, point in zip(poly.loop_indices, points, strict=True):
            layer[loop].uv = (corner + point / cell) / across


def test_unfold():
    """repair, unfold, repair clears the folds and crossings a decimated thin plate keeps (by
    collapses) and an undecimated one's crossing sheets (cut out and filled), leaving the audit
    clean; refuses a tube through the body, leaving it as it was; leaves an open dish's border
    open."""
    from blendkit import reduce, repair, scene

    def audited(obj):
        for layer in obj.data.uv_layers[:]:
            obj.data.uv_layers.remove(layer)
        _face_uvs(obj)
        return failing(obj)

    scene.reset()
    lines = []
    for name, half, budget, path in (
        ("decimated", 0.0005, 1500, "collapsed"),
        ("crossing", 0.005, None, "crossing_faces"),
    ):
        obj = _bladed_ball(name, half)
        if budget:
            reduce.decimate_to(obj, budget)
        repair.repair(obj)
        found = audited(obj)
        assert found == {"folds", "self_intersections"} - (
            set() if budget else {"folds"}
        ), "%s fixture fails %s: it no longer tests unfold" % (name, sorted(found))
        report = repair.unfold(obj)
        repair.repair(obj)
        left = audited(obj)
        assert not left, "%s still fails %s after unfold: %s" % (
            name,
            sorted(left),
            repair.summary(report),
        )
        assert report[path], "%s took no %s: %s" % (name, path, repair.summary(report))
        lines.append(
            "%s: folds %d -> 0, crossings %d -> 0 (%s %d)"
            % (
                name,
                report["folds_before"],
                report["crossings_before"],
                path,
                report[path],
            )
        )
    tube = _bladed_ball("tube", 0.0005, tube=True)
    reduce.decimate_to(tube, 1500)
    repair.repair(tube)
    faces = len(tube.data.polygons)
    try:
        repair.unfold(tube)
    except RuntimeError:
        pass
    else:
        raise AssertionError("unfold took the tube through the body")
    assert len(tube.data.polygons) == faces, "refused unfold changed the mesh"
    dish = _dish("open")
    opened = _open_edges(dish)
    repair.unfold(dish)
    assert _open_edges(dish) == opened, "unfold changed the dish's open border"
    return "; ".join(lines) + "; tube refused"


def _open_edges(obj):
    """How many of obj's edges have one face."""
    import bmesh

    bm = bmesh.new()
    bm.from_mesh(obj.data)
    try:
        return sum(1 for e in bm.edges if e.is_boundary)
    finally:
        bm.free()


def test_bake(out):
    """Bakes a red-metal high sphere from SRC onto a low one; the images must hold its colour."""
    from blendkit import audit, bake, materials, scene, uv

    scene.reset()
    high = scene.stash(
        sphere("high", 64, 32, materials.principled("red_metal", "#c0392b", 1.0, 0.3)),
        "high",
    )
    low = STATE["ball"] = sphere("ball", 12, 6, materials.principled("tmp", "#ffffff"))
    uv.unwrap(low, 128)
    # A 2% cage leaves black holes at this coarse ball's face centres (texture_coverage says so).
    report = bake.bake(
        high, low, out, "ball", size=128, samples=2, ao_samples=8, cage=0.05
    )
    for key in ("base_color", "normal", "orm"):
        assert os.path.isfile(report["images"][key]), "no %s image" % key
    r, g, b = report["stats"]["base_color"]["mean"]
    assert r > 0.3 and r > 2 * g, (
        "base colour isn't the source's red metal: mean %s" % [r, g, b]
    )
    assert scene.source("high") == high and len(high.data.materials) == 1, (
        "the source was touched"
    )
    result = audit.audit([low])
    bad = [g["gate"] for g in result["gates"] if not g["ok"]]
    assert not bad, "the baked ball fails %s" % bad
    return "base colour mean %s, normal max %s, cage %s m" % (
        [round(v, 2) for v in (r, g, b)],
        report["stats"]["normal"]["max"],
        report["cage_extrusion_m"],
    )


def _gltf_groups():
    """The open file's node groups by name, and the glTF Material Output group's socket names."""
    import bpy
    from blendkit import materials

    group = bpy.data.node_groups.get(materials.GLTF_OUTPUT)
    sockets = [s.name for s in group.interface.items_tree] if group else None
    return {g.name: g for g in bpy.data.node_groups}, sockets


def test_export(out):
    """Exports the baked ball and re-imports it; the check must pass and leave the scene alone,
    the ball's Occlusion-only glTF Material Output group (which the importer would reuse) too."""
    import bpy
    from blendkit import export

    low = STATE["ball"]
    groups, sockets = _gltf_groups()
    assert sockets is not None and "Iridescence Factor" not in sockets, (
        "the baked ball's glTF Material Output group has sockets %s" % sockets
    )
    path = export.export_glb([low], os.path.join(out, "ball.glb"))
    before = sorted(o.name for o in bpy.data.objects)
    result = export.check_glb(path, [low], budget=1000, height=1.0)
    assert result["ok"], "re-import problems: %s" % result["problems"]
    after = sorted(o.name for o in bpy.data.objects)
    assert before == after, "the re-import check left %s" % after
    assert _gltf_groups() == (groups, sockets), (
        "the re-import check changed the node groups to %s" % sorted(_gltf_groups()[0])
    )
    broken = os.path.join(out, "broken.glb")
    with open(broken, "wb") as f:
        f.write(b"not a GLB")
    try:
        export.reimport(broken)
    except RuntimeError:
        pass
    else:
        raise AssertionError("re-importing a broken GLB didn't fail")
    assert _gltf_groups() == (groups, sockets), (
        "a failed re-import changed the node groups to %s" % sorted(_gltf_groups()[0])
    )
    report = export.audit_glb(path)
    assert sorted(o.name for o in bpy.data.objects) == before, (
        "the GLB audit left objects behind"
    )
    assert {g["gate"] for g in report["gates"]} >= {
        "folds",
        "self_intersections",
        "texture_coverage",
    }
    assert report["objects"], "the GLB audit saw no objects"
    return "%d triangles, size %s m; GLB audit %s" % (
        result["found"]["triangles"],
        result["found"]["dimensions"],
        "passes"
        if report["ok"]
        else "fails " + ", ".join(g["gate"] for g in report["gates"] if not g["ok"]),
    )


def test_rebuild(out):
    """Exporting onto a model Godot has imported changes the GLB alone: the .import beside it, which
    holds the uid scenes refer to and the import settings, stays as it was."""
    from blendkit import export

    folder = os.path.join(out, "imported")
    path = export.export_glb([base()], os.path.join(folder, "crate.glb"))
    settings = path + ".import"
    imported = b'[remap]\n\nuid="uid://cai16x11ltyk3"\n\n[params]\n\nmeshes/generate_lods=false\n'
    with open(settings, "wb") as file:
        file.write(imported)
    with open(path, "rb") as file:
        built = file.read()
    export.export_glb([hung()], path)
    with open(path, "rb") as file:
        assert file.read() != built, "the rebuild didn't write the GLB"
    assert sorted(os.listdir(folder)) == ["crate.glb", "crate.glb.import"], (
        "the rebuild left %s" % sorted(os.listdir(folder))
    )
    with open(settings, "rb") as file:
        assert file.read() == imported, "the rebuild changed the .import"
    return "the GLB is written anew, its .import untouched"


def crouching(name="crouch"):
    """The box skinned to a one-bone rig whose action squashes it to 80% height from frame 1;
    the scene stands at frame 5. Returns (mesh, armature)."""
    import bpy
    from blendkit import scene

    obj = base()
    rig = scene.link(bpy.data.objects.new("rig", bpy.data.armatures.new("rig")))
    scene.select([rig])
    scene.operator(bpy.ops.object.mode_set, [rig], mode="EDIT")
    bone = rig.data.edit_bones.new("body")
    bone.head, bone.tail = (0.0, 0.0, 0.0), (0.0, 0.0, 0.6)
    scene.operator(bpy.ops.object.mode_set, [rig], mode="OBJECT")
    group = obj.vertex_groups.new(name="body")
    group.add(range(len(obj.data.vertices)), 1.0, "REPLACE")
    obj.parent = rig
    obj.modifiers.new("rig", "ARMATURE").object = rig
    pose = rig.pose.bones["body"]
    rig.animation_data_create().action = bpy.data.actions.new(name)
    for frame in (1, 10):
        pose.scale = (1.0, 0.8, 1.0)  # the bone's y runs up z
        pose.keyframe_insert("scale", frame=frame)
    bpy.context.scene.frame_set(5)
    return obj, rig


def test_export_rest(out):
    """A skinned box crouched by its action at every frame re-imports to its rest bounds."""
    import bpy
    from blendkit import export, scene

    obj, rig = crouching()
    posed = scene.bounds([obj])
    assert abs(posed[1].z - posed[0].z - 0.48) < 0.01, (
        "the rig doesn't crouch the box: %s" % (posed,)
    )
    path = export.export_glb([obj], os.path.join(out, "crouch.glb"))
    result = export.check_glb(path, [obj], height=0.6)
    assert result["ok"], "re-import problems: %s" % result["problems"]
    assert rig.data.pose_position == "POSE" and bpy.context.scene.frame_current == 5, (
        "pose state changed"
    )
    report = export.audit_glb(path)
    assert abs(report["dimensions_m"][2] - 0.6) < 0.006, (
        "the GLB audit measured %s" % report["dimensions_m"]
    )
    return "rest %s m both sides, posed height %.2f m" % (
        result["found"]["dimensions"],
        posed[1].z - posed[0].z,
    )


def test_export_pivot(out):
    """check_glb holds the lowest point at z 0 by default and the highest with pivot "top"."""
    from blendkit import export

    results = {}
    for name, make in (("standing", base), ("hung", hung)):
        obj = make()
        path = export.export_glb([obj], os.path.join(out, "%s.glb" % name))
        for pivot in ("bottom", "top"):
            problems = export.check_glb(path, [obj], pivot=pivot)["problems"]
            results[name, pivot] = problems
    passing = {k for k, v in results.items() if not v}
    assert passing == {("standing", "bottom"), ("hung", "top")}, (
        "check_glb problems: %s" % results
    )
    assert results["hung", "bottom"] == ["ground z -0.6000 m, not 0"], results
    assert results["standing", "top"] == ["top z 0.6000 m, not 0"], results
    return "standing GLB passes bottom only, hung GLB top only"


def test_bone_shapes(out):
    """A rigged GLB's asset objects leave out the mesh its import gives the bones as their custom
    shape, whatever either is called, unless it is named; inspect flags it and counts without it."""
    import contextlib
    import io

    import bpy
    import inspect_scene
    from blendkit import export, scene

    obj, _ = crouching()
    path = export.export_glb([obj], os.path.join(out, "rigged.glb"))
    scene.load(path)
    crate, shape = (bpy.context.scene.objects[n] for n in ("crate", "Icosphere"))
    crate.name, shape.name = "rock", "body"
    crate.name = "Icosphere"
    found = [o.name for o in scene.asset_objects()]
    assert found == ["Icosphere"], "asset objects %s" % found
    assert scene.asset_objects(["body"]) == [shape], "a named bone shape is left out"

    blend = os.path.join(out, "rigged.blend")
    scene.save(blend)
    printed, argv = io.StringIO(), sys.argv
    sys.argv = ["inspect", "--", blend]
    try:
        with contextlib.redirect_stdout(printed):
            inspect_scene.main()
    finally:
        sys.argv = argv
    lines = printed.getvalue().splitlines()
    flagged = [line.split()[0] for line in lines if line.endswith("bone shape")]
    assert flagged == ["body"], "inspect flagged %s" % flagged
    triangles = scene.triangles(bpy.context.scene.objects["Icosphere"])
    assert any(" %d triangles" % triangles in line for line in lines), (
        printed.getvalue()
    )
    return "the bones' shape is left out by use, kept by name"


def test_inspect_animation():
    """Inspect reports active actions and ordered NLA layers with their strip settings."""
    from inspect_scene import animation_details

    mesh, rig = crouching()
    anim = rig.animation_data
    active = anim.action
    assert animation_details(mesh.animation_data) is None

    base_track = anim.nla_tracks.new()
    base_track.name = "Base"
    base_strip = base_track.strips.new("Loop", 1, active.copy())
    base_strip.influence = 1.0
    layer = anim.nla_tracks.new(prev=base_track)
    layer.name = "Correction"
    layer.mute = True
    base_track.is_solo = True
    weighted = layer.strips.new("Offset", 1, active.copy())
    weighted.blend_type = "COMBINE"
    weighted.influence = 0.375
    weighted.mute = True
    animated = layer.strips.new("Fade", 20, active.copy())
    animated.blend_type = "COMBINE"
    animated.use_animated_influence = True
    animated.influence = 1.0

    details = animation_details(anim)
    assert details is not None
    assert details["active_action"] == {"name": active.name, "frame_range": [1, 10]}
    base_report, layer_report = details["nla_tracks"]
    assert base_report["name"] == base_track.name and base_report["solo"]
    assert not base_report["mute"]
    assert layer_report["name"] == layer.name and layer_report["mute"]
    assert not layer_report["solo"]
    assert base_report["strips"] == [
        {
            "name": base_strip.name,
            "action": base_strip.action.name,
            "blend_type": "REPLACE",
            "frame_start": 1,
            "frame_end": 10,
            "mute": False,
        }
    ]
    offset, fade = layer_report["strips"]
    assert offset["blend_type"] == "COMBINE" and offset["mute"]
    assert offset["influence"] == 0.375 and not offset["animated_influence"]
    assert fade["name"] == animated.name and fade["action"] == animated.action.name
    assert fade["frame_start"] == 20 and fade["frame_end"] == 29
    assert fade["influence"] == 1.0 and fade["animated_influence"]

    anim.action = None
    nla_only = animation_details(anim)
    assert nla_only is not None and nla_only["active_action"] is None
    return "active action, ordered NLA tracks and strip influence"


def test_normalize(out):
    """Imports the GLB, turns, scales and grounds it."""
    from blendkit import normalize, scene

    scene.reset()
    obj = normalize.import_source(os.path.join(out, "ball.glb"), "imported")
    obj.location = (3.0, 1.0, 2.0)
    report = normalize.normalize(obj, forward="+X", height=2.0)
    lo, hi = scene.bounds([obj])
    assert abs(hi.z - lo.z - 2.0) < 1e-3 and abs(lo.z) < 1e-6, "size %s, ground %s" % (
        hi - lo,
        lo.z,
    )
    assert abs(lo.x + hi.x) < 1e-4 and abs(lo.y + hi.y) < 1e-4, "not centred: %s %s" % (
        lo,
        hi,
    )
    return "dimensions %s m" % report["dimensions_m"]


def test_coplanar_skip():
    """Over the face limit, coplanar_overlaps reads skipped, never PASS."""
    from blendkit import audit, scene

    obj = base()
    report = audit.audit([obj])
    gate = next(g for g in report["gates"] if g["gate"] == "coplanar_overlaps")
    assert gate["value"] == 0 and not gate["skipped"], "the clean box: %s" % gate
    limit = audit.COPLANAR_FACES
    try:
        audit.COPLANAR_FACES = len(obj.data.polygons) - 1
        report = audit.audit([obj])
        both = audit.audit([obj, scene.link(obj.copy())])
    finally:
        audit.COPLANAR_FACES = limit
    gate = next(g for g in report["gates"] if g["gate"] == "coplanar_overlaps")
    assert gate["skipped"] and str(gate["value"]).startswith("skipped"), (
        "one object: %s" % gate
    )
    text = audit.format_report(report)
    row = next(
        line for line in text.splitlines() if line.startswith("coplanar_overlaps")
    )
    assert "SKIP" in row and "PASS" not in row, "the table says %r" % row
    assert "not measured: coplanar_overlaps" in text.splitlines()[-1], (
        text.splitlines()[-1]
    )
    gate = next(g for g in both["gates"] if g["gate"] == "coplanar_overlaps")
    assert gate["skipped"], "several objects: %s" % gate
    return "%r; several objects too" % " ".join(row.split())


def test_reduce():
    """Decimates to a budget, and remeshes with QuadriFlow."""
    import bpy
    from blendkit import reduce, repair, scene

    scene.reset()
    mat = bpy.data.materials.new("tmp")
    dense = sphere("dense", 64, 32, mat)
    report = reduce.decimate_to(dense, 500)
    assert report["triangles"] <= 500, "decimation stopped at %d" % report["triangles"]
    quads = sphere("quads", 64, 32, mat)
    repair.repair(quads)
    remesh = reduce.reduce(quads, 600, prefer="remesh")
    assert remesh["method"] == "remesh", "QuadriFlow failed: %s" % remesh["failed"]
    return "decimate steps %s; remesh %d faces" % (report["steps"], remesh["faces"])


def _order_hash(mesh):
    """A hash of mesh's elements in index order: positions, edges, and each face's corners."""
    import hashlib

    import numpy as np

    h = hashlib.sha256()
    for seq, field, count in (
        (mesh.vertices, "co", 3),
        (mesh.edges, "vertices", 2),
        (mesh.polygons, "loop_total", 1),
        (mesh.loops, "vertex_index", 1),
    ):
        data = np.empty(len(seq) * count, np.float32 if field == "co" else np.int32)
        seq.foreach_get(field, data)
        h.update(data.tobytes())
    return h.hexdigest()[:16]


def decimated_order(seed=None):
    """The order hash of the unfold fixture decimated to 1500 triangles; with seed, its vertices,
    edges and faces are shuffled first, as an upstream step numbering by pointer would
    (test_decimate_order runs this in a second Blender)."""
    import random

    from blendkit import reduce, scene

    scene.reset()
    obj = _bladed_ball("order", 0.0005)
    if seed is not None:
        _shuffle(obj, random.Random(seed))
    reduce.decimate_to(obj, 1500)
    return _order_hash(obj.data)


def _shuffle(obj, rng):
    """Renumbers obj's vertices, edges and faces at random."""
    _edit(
        obj,
        lambda bm: [
            seq.sort(key=lambda _: rng.random())
            for seq in (bm.verts, bm.edges, bm.faces)
        ],
    )


def _attached(obj):
    """obj's per-vertex and per-corner data keyed by position: an order-free fingerprint."""
    me = obj.data
    co = [v.co.to_tuple() for v in me.vertices]
    weights = sorted(
        (co[v.index], tuple((g.group, g.weight) for g in v.groups)) for v in me.vertices
    )
    keys = sorted(
        (k.name, co[i], d.co.to_tuple())
        for k in me.shape_keys.key_blocks
        for i, d in enumerate(k.data)
    )
    uv = me.uv_layers[0].data
    uvs = sorted(
        (
            p.material_index,
            sorted(
                (co[me.loops[li].vertex_index], uv[li].uv.to_tuple())
                for li in p.loop_indices
            ),
        )
        for p in me.polygons
    )
    return weights, keys, uvs


def test_decimate_order():
    """decimate_to numbers its result the same in a second Blender process from a shuffled copy
    of its input (the collapse passes its input's numbering on); order.by_position gives two
    shufflings of one mesh one order, keeping UVs, vertex groups, shape keys and materials on
    their elements."""
    import random
    import re
    import subprocess

    import bpy
    from blendkit import order, scene

    here = decimated_order()
    # This Blender's own path: binary_path skips the wrapper that adds numpy, and blender-cli
    # adds blendkit.
    path = [os.path.dirname(os.path.abspath(__file__)), *sys.path]
    expr = (
        "import sys; sys.path[:0] = %r; import selftest; "
        "print('ORDER', selftest.decimated_order(seed=1))" % path
    )
    run = subprocess.run(
        [bpy.app.binary_path, "-b", "--factory-startup", "--python-expr", expr],
        capture_output=True,
        text=True,
        timeout=300,
        check=False,
    )
    there = re.search(r"^ORDER (\w+)$", run.stdout, re.M)
    assert there, "the second Blender printed no order (exit %d): %s" % (
        run.returncode,
        run.stderr[-500:],
    )
    assert here == there.group(1), (
        "decimate_to's order differs by process: %s vs %s"
        % (
            here,
            there.group(1),
        )
    )

    scene.reset()
    obj = sphere("shuffled", 24, 12, bpy.data.materials.new("a"))
    obj.data.materials.append(bpy.data.materials.new("b"))
    _face_uvs(obj)
    group = obj.vertex_groups.new(name="height")
    for v in obj.data.vertices:
        group.add([v.index], v.co.z, "REPLACE")
    obj.shape_key_add(name="Basis")
    for d in obj.shape_key_add(name="swell").data:
        d.co *= 1.2
    for p in obj.data.polygons:
        p.material_index = int(p.center.x > 0)
    before = _attached(obj)
    hashes = []
    for seed in (1, 2):
        _shuffle(obj, random.Random(seed))
        order.by_position(obj.data)
        assert _attached(obj) == before, "by_position moved data off its elements"
        hashes.append(_order_hash(obj.data))
    assert hashes[0] == hashes[1], "two shufflings sort differently: %s" % hashes
    return "order %s in both processes, shuffled or not; data kept" % here


def test_quadriflow_short_edges():
    """A manifold sphere with one 0.05 mm edge: QuadriFlow itself rejects it, quadriflow_problems
    says why, and remesh_quads gets through it; so does a 1 cm sphere."""
    import bmesh
    import bpy
    from blendkit import reduce, repair, scene
    from mathutils import Matrix

    scene.reset()
    mat = bpy.data.materials.new("tmp")
    obj = sphere("short", 32, 16, mat)
    repair.repair(obj)

    def shorten(bm):
        bm.edges.ensure_lookup_table()
        edge = bm.edges[len(bm.edges) // 2]
        a = edge.verts[0].co.copy()
        cut = bmesh.ops.subdivide_edges(bm, edges=[edge], cuts=1)["geom_inner"][0]
        cut.co = a + (cut.co - a).normalized() * 5e-5

    _edit(obj, shorten)
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bad = sum(1 for e in bm.edges if not (e.is_manifold and e.is_contiguous))
    bm.free()
    assert not bad, "the sphere has %d non-manifold edges" % bad
    found = reduce.quadriflow_problems(obj.data)
    assert found == {"short edges": 1}, "quadriflow_problems found %s" % found
    try:
        scene.operator(
            bpy.ops.object.quadriflow_remesh, [obj], mode="FACES", target_faces=300
        )
    except RuntimeError:
        pass
    else:
        raise AssertionError(
            "QuadriFlow accepted the short edge: the preflight is out of date"
        )
    report = reduce.remesh_quads(obj, 300)
    tiny = sphere("tiny", 32, 16, mat)
    tiny.data.transform(Matrix.Scale(0.02, 4))
    small = reduce.remesh_quads(tiny, 300)
    return "QuadriFlow rejects %s; remesh_quads %d faces, 1 cm sphere %d faces" % (
        found,
        report["faces"],
        small["faces"],
    )


def test_sheet(out):
    """Renders a small sheet; it must not be blank and the silhouette row black on white."""
    from blendkit import render, scene

    obj = base()
    path = os.path.join(out, "sheet.png")
    result = render.sheet(
        [obj],
        path,
        views=["front", "3q_front"],
        modes=["clay", "silhouette"],
        width=256,
    )
    assert os.path.isfile(path), "no sheet written"
    px = render.load_pixels(path)
    assert px.std() > 0.05, "sheet is blank (std %.4f)" % px.std()
    silhouette = px[px.shape[0] // 2 + 2 :]
    assert silhouette.min() < 0.05 and silhouette.max() > 0.95, (
        "silhouette row isn't black on white"
    )
    assert not result["blank_tiles"], "blank tiles %s" % result["blank_tiles"]
    assert not scene.asset_objects()[1:], "the sheet left objects behind"
    return "%s, %dx%d px, rows %s" % (
        result["engine"],
        px.shape[1],
        px.shape[0],
        result["order"],
    )


def test_sheet_sides():
    """Views and focus regions are named for the subject's own sides, as a turnaround is: facing
    -Y, its own left (+X) is on the image's right from the front and left from the back, and the
    left view shows that side with the front toward the image's left."""
    from blendkit import render, scene
    from mathutils import Vector

    obj = base()
    left, front, up = Vector((1, 0, 0)), Vector((0, -1, 0)), Vector((0, 0, 1))
    # view: (a direction, the camera axis it lies along, which way): axes are right, up, back.
    expect = {
        "front": [(left, 0, 1), (front, 2, 1)],
        "back": [(left, 0, -1), (front, 2, -1)],
        "left": [(front, 0, -1), (left, 2, 1)],
        "right": [(front, 0, 1), (left, 2, -1)],
        "3q_front": [(front, 2, 1), (left, 2, 1)],
        "3q_back": [(front, 2, -1), (left, 2, -1)],
    }
    rig = render.Rig([obj], 64)
    wrong = []
    try:
        for view, checks in expect.items():
            rig.view(view)
            rot = rig.cam.matrix_world.to_3x3()
            axes = [rot.col[k] for k in range(3)]
            for direction, k, sign in [*checks, (up, 1, 1)]:
                if axes[k].dot(direction) * sign <= 0.1:
                    wrong.append("%s: %s along camera axis %d" % (view, direction, k))
    finally:
        rig.cleanup()
    lo, hi = scene.bounds([obj])
    for side, k, sign in [("left", 0, 1), ("right", 0, -1), ("front", 1, -1)]:
        if render.region(side, lo, hi)["centre"][k] * sign <= 0:
            wrong.append("focus %s: centre on the wrong side" % side)
    assert not wrong, "; ".join(wrong)
    assert not scene.asset_objects()[1:], "the rig left objects behind"
    return "%d views and 3 focus sides face as a turnaround names them" % len(expect)


def test_focus(out):
    """Renders close-ups of a corner of the box, given directly and from an audit report."""
    from blendkit import render, scene

    obj = base()
    report = {
        "dimensions_m": [1.0, 0.8, 0.6],
        "gates": [
            {
                "gate": "folds",
                "ok": False,
                "locations": [[0.5, 0.4, 0.6], [-0.5, 0.4, 0.6]],
            },
            {"gate": "symmetry", "ok": True, "locations": [[0.0, 0.0, 0.0]]},
        ],
    }
    focuses = render.focuses_from_audit(report)
    assert [f["centre"] for f in focuses] == [[0.5, 0.4, 0.6], [-0.5, 0.4, 0.6]], (
        focuses
    )
    results = render.focus_sheets(
        [obj],
        os.path.join(out, "sheet.png"),
        focuses[:1],
        modes=["clay", "wireframe"],
        width=7 * 48,
    )
    path = results[0]["path"]
    assert path.endswith("sheet_focus1.png") and os.path.isfile(path), (
        "no focus sheet: %s" % path
    )
    px = render.load_pixels(path)
    assert px.std() > 0.05, "focus sheet is blank (std %.4f)" % px.std()
    assert not results[0]["blank_tiles"], "blank tiles %s" % results[0]["blank_tiles"]
    assert not scene.asset_objects()[1:], "the focus sheet left objects behind"
    return "%dx%d px, rows %s" % (px.shape[1], px.shape[0], results[0]["order"])


def test_ownership():
    """clear_owned removes exactly what own tagged."""
    import bpy
    from blendkit import scene

    obj = base()
    scene.own("selftest", obj, obj.data)
    gone = scene.clear_owned("selftest")
    assert gone == 2 and bpy.context.scene.objects.get("crate") is None, (
        "cleared %d" % gone
    )
    return "cleared the owned object and mesh"


def main():
    """Runs every test and exits 1 if any failed."""
    p = cli.parser("blender-cli selftest", "Self-test blendkit in this Blender.", HELP)
    p.add_argument("--keep", metavar="DIR", help="write outputs to DIR and keep them")
    args = cli.parse(p)
    cli.require_blender(p)
    import shutil
    import tempfile
    import traceback

    import bpy

    out = (
        os.path.abspath(args.keep)
        if args.keep
        else tempfile.mkdtemp(prefix="blendkit_selftest_")
    )
    os.makedirs(out, exist_ok=True)
    STATE["out"] = out
    print(
        "blendkit selftest on Blender %s, outputs in %s" % (bpy.app.version_string, out)
    )
    tests = [("clean audit", test_audit), ("pivot top audit", test_pivot)]
    tests += [("break: " + b[0], make_break(*b)) for b in breaks()]
    tests += [("defect: " + d[0], make_defect(*d)) for d in defect_breaks()]
    tests += [
        ("bake", lambda: test_bake(out)),
        ("export + re-import", lambda: test_export(out)),
        ("export over an imported model", lambda: test_rebuild(out)),
        ("export + re-import at rest", lambda: test_export_rest(out)),
        ("export pivot top", lambda: test_export_pivot(out)),
        ("bone shapes", lambda: test_bone_shapes(out)),
        ("inspect animation", test_inspect_animation),
        ("import + normalize", lambda: test_normalize(out)),
        ("coplanar_overlaps skipped", test_coplanar_skip),
        ("repair winding", test_repair_winding),
        ("unfold", test_unfold),
        ("reduce", test_reduce),
        ("decimate order", test_decimate_order),
        ("QuadriFlow short edges", test_quadriflow_short_edges),
        ("sheet sides", test_sheet_sides),
        ("sheet", lambda: test_sheet(out)),
        ("focus sheet", lambda: test_focus(out)),
        ("ownership", test_ownership),
    ]
    failed = []
    for name, test in tests:
        try:
            print("PASS %s: %s" % (name, test()), flush=True)
        except Exception as error:
            failed.append(name)
            print("FAIL %s: %s" % (name, error), flush=True)
            traceback.print_exc()
    if not args.keep:
        shutil.rmtree(out, ignore_errors=True)
    print(
        "selftest: %d/%d passed%s"
        % (
            len(tests) - len(failed),
            len(tests),
            "; failed: " + ", ".join(failed) if failed else "",
        )
    )
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
