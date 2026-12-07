"""High-to-low baking with Cycles: normals and colour come from the untouched original, so a clean
low-poly keeps the source's small details without its broken geometry.

Base colour, roughness and metallic are baked through an emission shader on a copy of the high's
materials (a DIFFUSE bake darkens metals); normals are tangent space, OpenGL (+Y), as glTF and
Godot read them. Every baked image is checked for blank or black pixels.
"""

import os
from typing import Any

import bmesh
import bpy
import numpy as np

from . import materials, scene, uv

PASSES = ("normal", "base_color", "roughness", "metallic", "ao")
EMIT_INPUTS = {
    "base_color": "Base Color",
    "roughness": "Roughness",
    "metallic": "Metallic",
}
FILE_SUFFIX = {
    "base_color": "basecolor",
    "normal": "normal",
    "roughness": "roughness",
    "metallic": "metallic",
    "ao": "ao",
    "orm": "orm",
}
ORM_DEFAULT = {"ao": 1.0, "roughness": 0.5, "metallic": 0.0}


def image_stats(image, mask=None):
    """Pixel stats of image over mask (a bool (h, w) array, bottom row first; all texels if
    None): coverage %, RGB mean, largest channel std, max. Returns (stats, rgba array)."""
    w, h = image.size
    px = np.empty(w * h * 4, np.float32)
    image.pixels.foreach_get(px)
    px = px.reshape(h, w, 4)
    mask = np.ones((h, w), bool) if mask is None else mask
    rgb = px[mask][:, :3]
    stats: dict[str, Any] = {"coverage_pct": round(float(mask.mean() * 100.0), 2)}
    if len(rgb):
        stats.update(
            mean=[round(float(v), 4) for v in rgb.mean(axis=0)],
            std=round(float(rgb.std(axis=0).max()), 4),
            max=round(float(rgb.max()), 4),
        )
    return stats, px


def _extend(px, filled, steps):
    """Spreads filled texels' colours into unfilled neighbours, steps texels out (each takes the
    mean of its filled 4-neighbours); returns the new filled mask."""
    for _ in range(steps):
        total = np.zeros_like(px)
        count = np.zeros(filled.shape, np.float32)
        for axis, shift in ((0, 1), (0, -1), (1, 1), (1, -1)):
            total += np.roll(px * filled[..., None], shift, axis=axis)
            count += np.roll(filled, shift, axis=axis)
        grow = ~filled & (count > 0)
        if not grow.any():
            break
        px[grow] = total[grow] / count[grow][:, None]
        filled = filled | grow
    return filled


def _new_image(name, size, colour):
    image = bpy.data.images.new(name, size, size, alpha=False)
    image.colorspace_settings.name = materials.SRGB if colour else materials.DATA
    return image


def _working_copy(high):
    """A visible copy of high, with copies of its mesh and materials, to bake from and rewire."""
    work = high.copy()
    work.data = high.data.copy()
    for i, mat in enumerate(work.data.materials):
        if mat is not None:
            work.data.materials[i] = mat.copy()
    for key in (scene.OWNER, scene.SOURCE):
        if key in work:
            del work[key]
    scene.link(work)
    work.hide_render = False
    return work


def _route(mats, pass_name, warnings):
    """Rewires each material's output: the Principled input for pass_name into an emission
    shader, or (pass_name None) the original surface back."""
    for mat, original in mats:
        out = materials.output(mat)
        tree = mat.node_tree
        if pass_name is None:
            if original is not None:
                tree.links.new(original, out.inputs["Surface"])
            continue
        emit = materials.node(tree, "EMISSION") or tree.nodes.new("ShaderNodeEmission")
        emit.inputs["Strength"].default_value = 1.0
        tree.links.new(emit.outputs["Emission"], out.inputs["Surface"])
        for link in emit.inputs["Color"].links[:]:
            tree.links.remove(link)
        bsdf = materials.node(tree, "BSDF_PRINCIPLED")
        if bsdf is None:
            warnings.append(
                "%s has no Principled BSDF: baked its viewport colour" % mat.name
            )
            value = {"base_color": tuple(mat.diffuse_color)}.get(pass_name)
            emit.inputs["Color"].default_value = value or (
                *(ORM_DEFAULT[pass_name],) * 3,
                1.0,
            )
            continue
        socket = bsdf.inputs[EMIT_INPUTS[pass_name]]
        if socket.links:
            tree.links.new(socket.links[0].from_socket, emit.inputs["Color"])
        elif pass_name == "base_color":
            emit.inputs["Color"].default_value = tuple(socket.default_value)
        else:
            emit.inputs["Color"].default_value = (socket.default_value,) * 3 + (1.0,)


def _cycles(low, cage, samples):
    """Sets Cycles up for baking on the CPU; returns the cage extrusion in metres."""
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.samples = samples
    sc.cycles.use_denoising = False
    extrusion = cage * max(low.dimensions)
    return extrusion


def _bake_one(pass_name, work, low, target, image, extrusion, margin, samples):
    target.image = image
    for n in target.id_data.nodes:
        n.select = n == target
    target.id_data.nodes.active = target
    bpy.context.scene.cycles.samples = samples
    kind = {"normal": "NORMAL", "ao": "AO"}.get(pass_name, "EMIT")
    scene.select([work, low], active=low)
    scene.operator(
        bpy.ops.object.bake,
        [work, low],
        active=low,
        type=kind,
        use_selected_to_active=True,
        cage_extrusion=extrusion,
        max_ray_distance=extrusion * 2.0,
        margin=margin,
        margin_type="ADJACENT_FACES",
        normal_space="TANGENT",
        normal_r="POS_X",
        normal_g="POS_Y",
        normal_b="POS_Z",
        target="IMAGE_TEXTURES",
        use_clear=True,
        save_mode="INTERNAL",
    )


def _check(pass_name, image, mask, margin, low_name):
    """Stats over the texels low's UVs cover; raises if the bake is black there. Replaces the
    bake's own margin (its outer texels fade to black) with the islands' texels extended margin
    px outward, and fills the rest with the baked mean, so mipmaps don't bleed dark seams."""
    stats, px = image_stats(image, mask)
    if pass_name in ("base_color", "normal", "ao") and stats["max"] < 0.01:
        raise RuntimeError(
            "%s: the %s bake is black (check ray distance/cage, flipped normals, "
            "selection)" % (low_name, pass_name)
        )
    filled = _extend(px, mask.copy(), margin)
    px[~filled] = px[mask].mean(axis=0)
    image.pixels.foreach_set(px.ravel())
    image.update()
    if stats["std"] < 1e-3:
        stats["note"] = "uniform %s: a constant factor would do" % stats["mean"]
    return stats


def pack_orm(name, size, baked):
    """Packs baked "ao", "roughness" and "metallic" images into one Non-Color ORM image (R, G, B);
    a missing channel takes ORM_DEFAULT's constant."""
    image = bpy.data.images.new(name, size, size, alpha=False)
    image.colorspace_settings.name = materials.DATA
    out = np.ones((size, size, 4), np.float32)
    for channel, key in enumerate(("ao", "roughness", "metallic")):
        if key in baked:
            px = np.empty(size * size * 4, np.float32)
            baked[key].pixels.foreach_get(px)
            out[..., channel] = px.reshape(size, size, 4)[..., 0]
        else:
            out[..., channel] = ORM_DEFAULT[key]
    image.pixels.foreach_set(out.ravel())
    return image


def save_png(image, path):
    """Writes image to path as PNG (folders made); the image then reads from that file."""
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    image.filepath_raw = os.path.abspath(path)
    image.file_format = "PNG"
    image.save()
    return path


def _triangulate(low):
    """Triangulates low's mesh as the exporter would, so the normal bake matches the engine's
    triangles; returns whether anything changed."""
    if all(len(p.vertices) == 3 for p in low.data.polygons):
        return False
    bm = bmesh.new()
    bm.from_mesh(low.data)
    bmesh.ops.triangulate(
        bm, faces=bm.faces[:], quad_method="BEAUTY", ngon_method="BEAUTY"
    )
    bm.to_mesh(low.data)
    bm.free()
    return True


def bake(
    high,
    low,
    out_dir,
    name,
    size=1024,
    passes=PASSES,
    cage=0.02,
    margin=None,
    orm=True,
    samples=4,
    ao_samples=32,
    triangulate=True,
):
    """Bakes passes from high onto low's UVs at size px, saves PNGs in out_dir as
    <name>_<pass>.png and gives low one glTF-ready material named name. cage is the extrusion as a
    fraction of low's largest dimension; margin is in px (uv.margin_px by default). Returns a
    report: images (path per pass), stats per pass, warnings."""
    unknown = set(passes) - set(PASSES)
    if unknown:
        raise ValueError(
            "unknown bake passes %s; known: %s" % (sorted(unknown), PASSES)
        )
    if not low.data.uv_layers:
        raise RuntimeError("%s has no UVs: unwrap it before baking" % low.name)
    margin = uv.margin_px(size) if margin is None else margin
    report = {"images": {}, "stats": {}, "warnings": [], "triangulated": False}
    if triangulate:
        report["triangulated"] = _triangulate(low)
    mask = uv.coverage(low, size)
    if not mask.any():
        raise RuntimeError("%s's UVs cover no texels at %d px" % (low.name, size))
    work = _working_copy(high)
    mats = [
        (m, (materials.output(m).inputs["Surface"].links or [None])[0])
        for m in work.data.materials
        if m
    ]
    mats = [(m, link.from_socket if link else None) for m, link in mats]
    holder = bpy.data.materials.new(name + "_bake_target")
    target = holder.node_tree.nodes.new("ShaderNodeTexImage")
    low.data.materials.clear()
    low.data.materials.append(holder)
    baked = {}
    try:
        extrusion = _cycles(low, cage, samples)
        report["cage_extrusion_m"] = round(extrusion, 5)
        for pass_name in passes:
            image = _new_image(
                "%s_%s" % (name, FILE_SUFFIX[pass_name]),
                size,
                pass_name == "base_color",
            )
            _route(
                mats,
                pass_name if pass_name in EMIT_INPUTS else None,
                report["warnings"],
            )
            _bake_one(
                pass_name,
                work,
                low,
                target,
                image,
                extrusion,
                margin,
                ao_samples if pass_name == "ao" else samples,
            )
            report["stats"][pass_name] = _check(
                pass_name, image, mask, margin, low.name
            )
            baked[pass_name] = image
    finally:
        low.data.materials.clear()
        bpy.data.materials.remove(holder)
        for mat, _ in mats:
            bpy.data.materials.remove(mat)
        scene.remove([work])
    if orm and baked.keys() & {"ao", "roughness", "metallic"}:
        packed = pack_orm("%s_orm" % name, size, baked)
        for key in ("ao", "roughness", "metallic"):
            if key in baked:
                bpy.data.images.remove(baked.pop(key))
        baked["orm"] = packed
    for key, image in baked.items():
        report["images"][key] = save_png(
            image, os.path.join(out_dir, "%s_%s.png" % (name, FILE_SUFFIX[key]))
        )
    mat = materials.textured(
        name,
        base_color=baked.get("base_color"),
        normal=baked.get("normal"),
        orm=baked.get("orm"),
        roughness=baked.get("roughness"),
        metallic=baked.get("metallic"),
        ao=baked.get("ao"),
    )
    low.data.materials.append(mat)
    report["material"] = mat.name
    return report
