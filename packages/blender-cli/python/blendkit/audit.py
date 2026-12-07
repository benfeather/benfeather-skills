"""Numeric QA of game-asset objects: geometry, transforms, normals, folds, self-intersections,
UVs, materials, texture coverage, symmetry, skin weights, budgets. audit() returns plain numbers
per object and a list of PASS/FAIL gates, the defect gates with their worst world-space locations;
agents misjudge their own renders, so these numbers are what a "done" claim rests on.
"""

import math
import os
from typing import Any

import bpy

from . import defects, materials, measure, scene, uv

UV_OVERLAP_LIMIT = 1.0  # % of covered texels
TEXEL_TOLERANCE = 0.2  # islands within +-20% of the target density
CRUMB = 0.001  # islands under this share of the area are crumbs
TEXTURE_BAD_LIMIT = (
    0.5  # % of covered base colour texels that may be near-black or blank
)
SYMMETRY_TOL = 0.005  # m a vertex's mirror image may lie from the surface
COPLANAR_FACES = 100000  # coplanar_overlaps is skipped above this many faces
GROUND_TOL = 0.001  # m the pivot's side of the bounds may lie from z 0
# The pivot conventions ground_z checks: the lowest point at z 0 (a prop standing on the
# floor) or the highest (a fixture hung from its ceiling mount).
PIVOTS = ("bottom", "top")


def check_pivot(pivot):
    """Raises ValueError unless pivot is one of PIVOTS."""
    if pivot not in PIVOTS:
        raise ValueError("pivot must be one of %s, not %r" % (", ".join(PIVOTS), pivot))


def pivot_z(lo, hi, pivot):
    """The z of the bounds' side the pivot is on: lo.z for "bottom", hi.z for "top"."""
    check_pivot(pivot)
    return lo.z if pivot == "bottom" else hi.z


def geometry(obj, crumb=CRUMB, fold_angle=defects.FOLD_ANGLE, intersections=True):
    """Geometry numbers for obj's evaluated mesh in world space; topology counts are taken after
    welding a copy, so glTF's seam splits don't read as holes. folds holds defects.folds at
    fold_angle; self_intersections defects.self_intersections, or None when not intersections;
    coplanar_overlaps a coplanar() finding."""
    bm = measure.bmesh_of(obj)
    dist = measure.weld_distance(bm)
    out: dict[str, Any] = {
        "triangles": sum(len(f.verts) - 2 for f in bm.faces),
        "vertices": len(bm.verts),
        "ngons": sum(1 for f in bm.faces if len(f.verts) > 4),
        "loose": sum(1 for v in bm.verts if not v.link_edges)
        + sum(1 for e in bm.edges if not e.link_faces),
        "zero_area": sum(1 for f in bm.faces if f.calc_area() < dist * dist),
    }
    out["doubled_verts"] = measure.weld(bm, dist)
    out["non_manifold"] = sum(1 for e in bm.edges if e.link_faces and not e.is_manifold)
    out["excess_edge_faces"] = sum(1 for e in bm.edges if len(e.link_faces) > 2)
    out["inconsistent_normals"] = sum(
        1 for e in bm.edges if e.is_manifold and not e.is_contiguous
    )
    groups = measure.islands(bm)
    areas = [sum(f.calc_area() for f in g) for g in groups]
    total = sum(areas) or 1.0
    out["islands"] = len(groups)
    out["crumbs"] = sum(1 for a in areas if a < crumb * total and a < max(areas))
    out["inside_out"] = sum(
        1 for g in groups if measure.is_closed(g) and measure.signed_volume(g) < 0
    )
    out["folds"] = defects.folds(bm, fold_angle)
    out["self_intersections"] = (
        defects.self_intersections(bm, groups) if intersections else None
    )
    out["coplanar_overlaps"] = coplanar(bm)
    bm.free()
    return out


def coplanar(bm):
    """measure.coplanar_overlaps on bm as {pairs, faces, skipped, reason}: skipped over
    COPLANAR_FACES faces, or when its test limit ran out before finding a pair (so 0 isn't
    a measurement)."""
    out = {
        "pairs": 0,
        "faces": len(bm.faces),
        "skipped": len(bm.faces) > COPLANAR_FACES,
        "reason": "",
    }
    if out["skipped"]:
        out["reason"] = "over %d faces" % COPLANAR_FACES
        return out
    out["pairs"], checked = measure.coplanar_overlaps(bm)
    if not checked and not out["pairs"]:
        out["skipped"], out["reason"] = True, "test limit ran out"
    return out


def transforms(obj):
    """Rotation (degrees), scale and determinant of obj's world matrix, and whether they're clean."""
    bpy.context.view_layer.update()
    _, rot, scale = obj.matrix_world.decompose()
    angle = math.degrees(rot.angle)
    angle = min(angle, 360.0 - angle)
    det = obj.matrix_world.determinant()
    ok = angle < 0.01 and all(abs(s - 1.0) < 1e-4 for s in scale) and det > 0
    return {
        "rotation_deg": round(angle, 4),
        "scale": [round(s, 5) for s in scale],
        "determinant": round(det, 5),
        "clean": ok,
    }


def _image_ok(image):
    if image.packed_file is not None or image.source == "GENERATED":
        return True
    return os.path.isfile(bpy.path.abspath(image.filepath, library=image.library))


def material_checks(obj, texture_max=None):
    """Material problems on obj: empty slots, non-Principled materials, wrong colour spaces,
    non-power-of-two or oversized or missing images, backface culling off. Lists of names."""
    out = {
        "empty_slots": 0,
        "non_principled": [],
        "colour_spaces": [],
        "image_pot": [],
        "image_max": [],
        "missing_images": [],
        "backface_culling": [],
        "texture_px": 0,
    }
    mats = list(obj.data.materials)
    out["empty_slots"] = sum(1 for m in mats if m is None) + (0 if mats else 1)
    for mat in [m for m in mats if m is not None]:
        if materials.principled_of(mat) is None:
            out["non_principled"].append(mat.name)
        if not mat.use_backface_culling:
            out["backface_culling"].append(mat.name)
        for tex, roles in materials.image_roles(mat):
            image = tex.image
            if image is None or not _image_ok(image):
                out["missing_images"].append(
                    "%s:%s" % (mat.name, image.name if image else tex.name)
                )
                continue
            w, h = image.size
            if (
                roles
                and image.colorspace_settings.name
                != materials.expected_colour_space(roles)
            ):
                out["colour_spaces"].append(
                    "%s (%s, feeds %s)"
                    % (
                        image.name,
                        image.colorspace_settings.name,
                        "/".join(sorted(roles)),
                    )
                )
            if w & (w - 1) or h & (h - 1):
                out["image_pot"].append("%s %dx%d" % (image.name, w, h))
            if texture_max and max(w, h) > texture_max:
                out["image_max"].append("%s %dx%d" % (image.name, w, h))
            if "Base Color" in roles:
                out["texture_px"] = max(out["texture_px"], w, h)
    return out


def uv_checks(obj, texture_size):
    """UV numbers for obj: maps present, overlap %, corners outside 0-1 %, texel density px/m."""
    if not obj.data.uv_layers:
        return {"uv_maps": 0}
    overlap, outside = uv.overlap(obj)
    density = uv.texel_density(obj, texture_size)
    return {
        "uv_maps": len(obj.data.uv_layers),
        "uv_overlap_pct": round(overlap, 3),
        "uv_outside_pct": round(outside, 3),
        "uv_islands": density["islands"],
        "texel_min": round(density["min"], 1),
        "texel_median": round(density["median"], 1),
        "texel_max": round(density["max"], 1),
        "texture_px": texture_size,
    }


def weight_checks(obj):
    """Skin weights of an armature-deformed obj: unweighted verts, verts over 4 influences, sums
    off 1 by > 0.001, and influences from non-deform bones. None if obj isn't skinned."""
    arms = [m.object for m in obj.modifiers if m.type == "ARMATURE" and m.object]
    if not arms:
        return None
    deform = {b.name for a in arms for b in a.data.bones if b.use_deform}
    names = {g.index: g.name for g in obj.vertex_groups}
    out = {"unweighted": 0, "over_4": 0, "unnormalised": 0, "non_deform": 0}
    for v in obj.data.vertices:
        groups = [g for g in v.groups if g.weight > 0 and names.get(g.group) in deform]
        out["non_deform"] += sum(
            1 for g in v.groups if g.weight > 0 and names.get(g.group) not in deform
        )
        out["unweighted"] += not groups
        out["over_4"] += len(groups) > 4
        out["unnormalised"] += (
            bool(groups) and abs(sum(g.weight for g in groups) - 1.0) > 1e-3
        )
    return out


def _gate(
    gates, name, value, unit, ok, limit="", detail="", locations=(), skipped=False
):
    """Adds a gate. A skipped gate wasn't measured: it doesn't fail the audit, and reads SKIP,
    never PASS."""
    gates.append(
        {
            "gate": name,
            "value": value,
            "unit": unit,
            "limit": limit,
            "ok": bool(ok),
            "skipped": bool(skipped),
            "detail": detail,
            "locations": list(locations),
        }
    )


def _worst(found, diag):
    """The worst LOCATIONS of several findings' locations [(score, [x, y, z])], kept apart, as
    [[x, y, z]] worst first."""
    from mathutils import Vector

    cands = [(score, Vector(at)) for f in found for score, at in f["locations"]]
    return [at for _, at in defects.spread(cands, diag)]


def audit(
    objects,
    budget=None,
    texel=None,
    texture_max=None,
    texture_size=None,
    seams_split=False,
    skip=(),
    fold_angle=defects.FOLD_ANGLE,
    symmetric=False,
    symmetry_axis="x",
    symmetry_tol=SYMMETRY_TOL,
    pivot="bottom",
):
    """Audits objects (meshes). budget is a triangle limit, texel a target px/m (islands within
    +-20%), texture_max the largest image side. seams_split says the meshes came from a glTF
    (whose seams are split), so doubled verts aren't gated. fold_angle is the normal difference
    (degrees) that makes a fold; symmetric gates mirror symmetry about symmetry_axis = 0 within
    symmetry_tol m. pivot says which side of the bounds the ground_z gate holds at z 0:
    "bottom" (the lowest point) or "top" (the highest, for a hung fixture). Gates in skip are dropped (the costly ones aren't measured). Returns
    {objects, gates, ok, skipped}; each gate is {gate, value, unit, limit, ok, skipped, detail,
    locations}, and skipped names the gates too costly to measure on these meshes."""
    check_pivot(pivot)
    report = {"objects": {}, "gates": [], "pivot": pivot}
    for obj in objects:
        mats = material_checks(obj, texture_max)
        size = texture_size or mats["texture_px"] or 1024
        report["objects"][obj.name] = dict(
            geometry(
                obj,
                fold_angle=fold_angle,
                intersections="self_intersections" not in skip,
            ),
            transforms=transforms(obj),
            materials=mats,
            uv=uv_checks(obj, size),
            weights=weight_checks(obj),
            custom_normals=obj.data.has_custom_normals,
            texture=None
            if "texture_coverage" in skip
            else defects.texture_coverage(obj),
        )
    if symmetric and "symmetry" not in skip:
        report["symmetry"] = defects.symmetry(objects, symmetry_axis)
        report["symmetry"]["tolerance_m"] = symmetry_tol
    if len(objects) > 1:
        bm = measure.combined(objects)
        report["coplanar_overlaps"] = coplanar(bm)
        bm.free()
    _gates(report, objects, budget, texel, texture_max, seams_split, pivot)
    report["gates"] = [g for g in report["gates"] if g["gate"] not in skip]
    report["ok"] = all(g["ok"] for g in report["gates"])
    report["skipped"] = [g["gate"] for g in report["gates"] if g["skipped"]]
    return report


def _gates(report, objects, budget, texel, texture_max, seams_split, pivot):
    obs = report["objects"].values()
    gates = report["gates"]

    def total(key):
        return sum(o.get(key, 0) for o in obs)

    units = bpy.context.scene.unit_settings
    _gate(
        gates,
        "units",
        "%s x%g" % (units.system, units.scale_length),
        "",
        units.system == "METRIC" and abs(units.scale_length - 1.0) < 1e-6,
        "METRIC x1",
    )
    lo, hi = scene.bounds(objects)
    report["dimensions_m"] = [round(float(v), 4) for v in hi - lo]
    report["triangles"] = total("triangles")
    _gate(
        gates,
        "transforms",
        sum(not o["transforms"]["clean"] for o in obs),
        "objects",
        sum(not o["transforms"]["clean"] for o in obs) == 0,
        "0 (rot 0, scale 1, det > 0)",
    )
    z = pivot_z(lo, hi, pivot)
    _gate(
        gates,
        "ground_z",
        round(z, 4),
        "m",
        abs(z) <= GROUND_TOL,
        "0 +-%g" % GROUND_TOL if pivot == "bottom" else "top 0 +-%g" % GROUND_TOL,
        detail="" if pivot == "bottom" else "pivot top: the highest point",
    )
    for key in (
        "non_manifold",
        "loose",
        "zero_area",
        "inconsistent_normals",
        "inside_out",
        "crumbs",
    ) + (() if seams_split else ("doubled_verts",)):
        _gate(gates, key, total(key), "count", total(key) == 0, "0")
    # Parts of separate objects z-fight too, so several objects are measured together.
    _coplanar_gate(
        gates,
        [report["coplanar_overlaps"]]
        if "coplanar_overlaps" in report
        else [o["coplanar_overlaps"] for o in obs],
    )
    diag = (hi - lo).length or 1.0
    found = [o["folds"] for o in obs]
    excused = sum(f["sharp_excused"] for f in found)
    _gate(
        gates,
        "folds",
        _total(found, "count"),
        "edges",
        not _total(found, "count"),
        "0",
        "max %.1f deg; %d sharp-marked edges excused"
        % (max(f["max_deg"] for f in found), excused),
        _worst(found, diag),
    )
    _intersection_gate(
        gates, [o["self_intersections"] for o in obs if o["self_intersections"]], diag
    )
    _gate(
        gates,
        "uv_present",
        sum(o["uv"]["uv_maps"] == 0 for o in obs),
        "objects without",
        all(o["uv"]["uv_maps"] for o in obs),
        "0",
    )
    worst = max((o["uv"].get("uv_overlap_pct", 0.0) for o in obs), default=0.0)
    _gate(
        gates,
        "uv_overlap",
        worst,
        "%",
        worst <= UV_OVERLAP_LIMIT,
        "<= %g" % UV_OVERLAP_LIMIT,
    )
    outside = max((o["uv"].get("uv_outside_pct", 0.0) for o in obs), default=0.0)
    _gate(gates, "uv_outside", outside, "% corners", outside == 0.0, "0")
    _texture_gate(gates, [o["texture"] for o in obs if o["texture"] is not None], diag)
    if texel:
        lo_d = min((o["uv"].get("texel_min", 0.0) for o in obs), default=0.0)
        hi_d = max((o["uv"].get("texel_max", 0.0) for o in obs), default=0.0)
        _gate(
            gates,
            "texel",
            "%.0f-%.0f" % (lo_d, hi_d),
            "px/m",
            texel * (1 - TEXEL_TOLERANCE) <= lo_d
            and hi_d <= texel * (1 + TEXEL_TOLERANCE),
            "%g +-20%%" % texel,
        )
    _gate(
        gates,
        "empty_slots",
        sum(o["materials"]["empty_slots"] for o in obs),
        "count",
        not any(o["materials"]["empty_slots"] for o in obs),
        "0",
    )
    for key in (
        "non_principled",
        "colour_spaces",
        "image_pot",
        "missing_images",
        "backface_culling",
    ) + (("image_max",) if texture_max else ()):
        names = sorted({n for o in obs for n in o["materials"][key]})
        _gate(gates, key, len(names), "count", not names, "0", "; ".join(names))
    skinned = [o["weights"] for o in obs if o["weights"]]
    if skinned:
        bad = sum(sum(w.values()) for w in skinned)
        _gate(gates, "weights", bad, "verts", bad == 0, "0")
    if budget:
        _gate(
            gates,
            "budget",
            report["triangles"],
            "tris",
            report["triangles"] <= budget,
            "<= %d" % budget,
        )
    sym = report.get("symmetry")
    if sym:
        _gate(
            gates,
            "symmetry",
            sym["max_m"],
            "m",
            sym["max_m"] <= sym["tolerance_m"],
            "<= %g" % sym["tolerance_m"],
            "p95 %g m; mirror about %s=0; %d verts"
            % (sym["p95_m"], sym["axis"], sym["verts"]),
            [at for d, at in sym["locations"] if d > sym["tolerance_m"]],
        )


def _total(found, key):
    """The sum of key over a list of findings."""
    return sum(f[key] for f in found)


def _intersection_gate(gates, found, diag):
    if not found:
        return
    skipped = [f["faces"] for f in found if f["skipped"]]
    pairs = _total(found, "pairs")
    value = "skipped (%d faces)" % max(skipped) if len(skipped) == len(found) else pairs
    detail = "%d pairs between separate islands (not gated)" % _total(
        found, "between_islands"
    )
    if skipped and len(skipped) < len(found):
        detail += "; skipped on %d objects over %d faces" % (
            len(skipped),
            defects.SELF_INTERSECTION_FACES,
        )
    _gate(
        gates,
        "self_intersections",
        value,
        "face pairs",
        pairs == 0,
        "0",
        detail,
        _worst(found, diag),
        skipped=len(skipped) == len(found),
    )


def _coplanar_gate(gates, found):
    pairs = _total(found, "pairs")
    skipped = [f for f in found if f["skipped"]]
    whole = len(skipped) == len(found) and not pairs
    value = "skipped (%d faces)" % max(f["faces"] for f in skipped) if whole else pairs
    detail = "; ".join(sorted({f["reason"] for f in skipped}))
    if skipped and not whole:
        detail = "%d of %d meshes not measured: %s" % (len(skipped), len(found), detail)
    _gate(
        gates,
        "coplanar_overlaps",
        value,
        "face pairs",
        pairs == 0,
        "0",
        detail,
        skipped=whole,
    )


def _texture_gate(gates, found, diag):
    with_images = [f for f in found if f["images"]]
    if not with_images:
        if found:
            _gate(
                gates,
                "texture_coverage",
                "n/a",
                "% texels",
                True,
                "<= %g" % TEXTURE_BAD_LIMIT,
                "no base colour image",
            )
        return
    covered, bad = _total(with_images, "covered"), _total(with_images, "bad")
    pct = round(100.0 * bad / covered, 3) if covered else 0.0
    _gate(
        gates,
        "texture_coverage",
        pct,
        "% texels",
        pct <= TEXTURE_BAD_LIMIT,
        "<= %g" % TEXTURE_BAD_LIMIT,
        "%d black, %d blank of %d texels in %s"
        % (
            _total(with_images, "black"),
            _total(with_images, "blank"),
            covered,
            ", ".join(sorted({n for f in with_images for n in f["images"]})),
        ),
        _worst(with_images, diag),
    )


def format_report(report):
    """The audit as text: the gate table, the failing gates' worst locations, then one line of
    numbers per object."""
    from .cli import table

    rows = [
        (
            g["gate"],
            g["value"],
            g["unit"],
            g["limit"],
            "SKIP" if g["skipped"] else "PASS" if g["ok"] else "FAIL",
            g["detail"][:70],
        )
        for g in report["gates"]
    ]
    lines = [table(rows, ("gate", "value", "unit", "limit", "result", "detail")), ""]
    where = [g for g in report["gates"] if not g["ok"] and g.get("locations")]
    if where:
        lines.append(
            "where (x, y, z in m, worst first; blender-cli sheet --focus-from-audit renders them):"
        )
        lines += [
            "  %s: %s"
            % (
                g["gate"],
                " ".join("(%.3f, %.3f, %.3f)" % tuple(at) for at in g["locations"]),
            )
            for g in where
        ]
        lines.append("")
    lines.append(
        "dimensions %s m, triangles %d" % (report["dimensions_m"], report["triangles"])
    )
    for name, o in report["objects"].items():
        u, t = o["uv"], o["transforms"]
        lines.append(
            "%s: %d tris, %d verts, %d islands, %d ngons, custom normals %s, rot %.3f deg, "
            "scale %s; uv: %d maps, %d islands, texel %s-%s px/m (median %s) at %s px"
            % (
                name,
                o["triangles"],
                o["vertices"],
                o["islands"],
                o["ngons"],
                "yes" if o["custom_normals"] else "no",
                t["rotation_deg"],
                t["scale"],
                u["uv_maps"],
                u.get("uv_islands", 0),
                u.get("texel_min", "-"),
                u.get("texel_max", "-"),
                u.get("texel_median", "-"),
                u.get("texture_px", "-"),
            )
        )
    lines.append(
        "RESULT: %s%s"
        % (
            "PASS"
            if report["ok"]
            else "FAIL (%s)"
            % ", ".join(g["gate"] for g in report["gates"] if not g["ok"]),
            "; not measured: %s" % ", ".join(report["skipped"])
            if report["skipped"]
            else "",
        )
    )
    return "\n".join(lines)
