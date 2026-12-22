"""blender-cli inspect: print a scene summary of a .blend or model file. See --help."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from blendkit import cli

HELP = """\
Prints what a file holds, one line per object: type, collection, dimensions (m), triangle count
(after modifiers), modifiers and materials. It lists each animated object's active action
and NLA tracks and strips, then the scene's units and images. Hidden objects, the SRC
collection and bones' custom shapes are marked, and the last two are left out of the triangle
total. Read-only: nothing is saved except the optional JSON report.

examples:
  blender-cli inspect crate.blend
  blender-cli inspect tripo_raw.glb --json crate.json
"""


def _strip_details(strip):
    details = {
        "name": strip.name,
        "action": strip.action.name if strip.action is not None else None,
        "blend_type": strip.blend_type,
        "frame_start": strip.frame_start,
        "frame_end": strip.frame_end,
        "mute": strip.mute,
    }
    if strip.use_animated_influence or strip.influence != 1.0:
        details["influence"] = strip.influence
        details["animated_influence"] = strip.use_animated_influence
    if strip.strips:
        details["strips"] = [_strip_details(child) for child in strip.strips]
    return details


def animation_details(animation):
    """Summarize the active action and NLA stack in Blender's track and strip order."""
    if animation is None:
        return None
    action = animation.action
    return {
        "active_action": (
            {"name": action.name, "frame_range": list(action.frame_range)}
            if action is not None
            else None
        ),
        "nla_tracks": [
            {
                "name": track.name,
                "mute": track.mute,
                "solo": track.is_solo,
                "strips": [_strip_details(strip) for strip in track.strips],
            }
            for track in animation.nla_tracks
        ],
    }


def _yes_no(value):
    return "yes" if value else "no"


def _strip_lines(strip, indent):
    action = repr(strip["action"]) if strip["action"] is not None else "none"
    line = (
        f"{indent}strip {strip['name']!r}: action {action}, {strip['blend_type']}, "
        f"frames {strip['frame_start']:g}..{strip['frame_end']:g}, "
        f"mute={_yes_no(strip['mute'])}"
    )
    if "influence" in strip:
        line += f", influence={strip['influence']:g}"
        if strip["animated_influence"]:
            line += " (animated)"
    yield line
    for child in strip.get("strips", ()):
        yield from _strip_lines(child, indent + "  ")


def _animation_lines(name, details):
    action = details["active_action"]
    label = "none"
    if action is not None:
        start, end = action["frame_range"]
        label = f"{action['name']!r} (frames {start:g}..{end:g})"
    yield f"animation {name!r}: active action {label}"
    for track in details["nla_tracks"]:
        yield (
            f"  NLA track {track['name']!r} "
            f"(mute={_yes_no(track['mute'])}, solo={_yes_no(track['solo'])})"
        )
        for strip in track["strips"]:
            yield from _strip_lines(strip, "    ")


def main():
    """Prints the summary."""
    p = cli.parser(
        "blender-cli inspect",
        "Summarise a .blend, .glb, .gltf, .fbx or .obj scene.",
        HELP,
    )
    p.add_argument("file", help="the .blend or model file to read")
    p.add_argument(
        "--json", metavar="OUT", help="also write the summary as JSON to OUT"
    )
    args = cli.parse(p)
    cli.require_blender(p)
    import json

    import bpy
    from blendkit import scene

    if not os.path.isfile(args.file):
        cli.fail("no such file: %s" % args.file)
    scene.load(args.file)
    src = {
        o
        for c in bpy.data.collections
        if c.get(scene.SOURCE) == scene.SRC
        for o in c.all_objects
    }
    shapes = scene.bone_shapes()
    rows, objects, total = [], [], 0
    for obj in bpy.context.scene.objects[:]:
        tris = scene.triangles(obj) if obj.type == "MESH" else ""
        dims = "x".join("%.3f" % d for d in obj.dimensions)
        mods = ",".join(m.type.lower() for m in obj.modifiers) or "-"
        mats = (
            ",".join(
                s.material.name if s.material else "<empty>" for s in obj.material_slots
            )
            or "-"
        )
        colls = ",".join(c.name for c in obj.users_collection)
        marks = {
            "SRC": obj in src,
            "hidden": obj.hide_get() or obj.hide_render,
            "bone shape": obj in shapes,
        }
        flags = " ".join(mark for mark, holds in marks.items() if holds) or "-"
        rows.append((obj.name, obj.type, colls, dims, tris, mods, mats, flags))
        if tris != "" and obj not in src and obj not in shapes:
            total += tris
        summary: dict[str, object] = dict(
            zip(
                (
                    "name",
                    "type",
                    "collections",
                    "dimensions",
                    "triangles",
                    "modifiers",
                    "materials",
                    "flags",
                ),
                rows[-1],
                strict=True,
            )
        )
        details = animation_details(obj.animation_data)
        if details is not None:
            summary["animation"] = details
        objects.append(summary)
    print(
        cli.table(
            rows,
            (
                "object",
                "type",
                "collection",
                "size m",
                "tris",
                "modifiers",
                "materials",
                "flags",
            ),
        )
    )
    for summary in objects:
        if "animation" in summary:
            print(
                "\n"
                + "\n".join(_animation_lines(summary["name"], summary["animation"]))
            )
    units = bpy.context.scene.unit_settings
    images = [
        "%s %dx%d %s" % (i.name, i.size[0], i.size[1], i.colorspace_settings.name)
        for i in bpy.data.images
        if i.users
    ]
    print(
        "\nunits %s x%g; %d objects, %d triangles in the asset's meshes"
        % (
            units.system,
            units.scale_length,
            len(rows),
            total,
        )
    )
    print("images: %s" % ("; ".join(images) or "none"))
    if args.json:
        with open(args.json, "w") as file:
            json.dump({"objects": objects, "images": images}, file, indent=2)


if __name__ == "__main__":
    main()
