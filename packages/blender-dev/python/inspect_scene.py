"""blender-dev inspect: print a scene summary of a .blend or model file. See --help."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from blendkit import cli

HELP = """\
Prints what a file holds, one line per object: type, collection, dimensions (m), triangle count
(after modifiers), modifiers and materials; then the scene's units, SRC originals and image
list. Hidden objects and the SRC collection are marked. Read-only: nothing is saved.

examples:
  blender-dev inspect crate.blend
  blender-dev inspect tripo_raw.glb --json crate.json
"""


def main():
    """Prints the summary."""
    p = cli.parser(
        "blender-dev inspect",
        "Summarise a .blend, .glb, .gltf, .fbx or .obj scene.",
        HELP,
    )
    p.add_argument("file", help="the .blend or model file to read")
    p.add_argument(
        "--json", metavar="OUT", help="also write the summary as JSON to OUT"
    )
    args = cli.parse(p)
    cli.need_blender(__file__)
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
    rows, objects = [], []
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
        flags = ("SRC " if obj in src else "") + (
            "hidden" if obj.hide_get() or obj.hide_render else ""
        )
        rows.append(
            (obj.name, obj.type, colls, dims, tris, mods, mats, flags.strip() or "-")
        )
        objects.append(
            dict(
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
        )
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
    units = bpy.context.scene.unit_settings
    images = [
        "%s %dx%d %s" % (i.name, i.size[0], i.size[1], i.colorspace_settings.name)
        for i in bpy.data.images
        if i.users
    ]
    print(
        "\nunits %s x%g; %d objects, %d triangles in meshes outside SRC"
        % (
            units.system,
            units.scale_length,
            len(rows),
            sum(r[4] for r in rows if r[4] != "" and "SRC" not in r[7]),
        )
    )
    print("images: %s" % ("; ".join(images) or "none"))
    if args.json:
        with open(args.json, "w") as file:
            json.dump({"objects": objects, "images": images}, file, indent=2)


if __name__ == "__main__":
    main()
