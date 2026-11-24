"""blender-dev export-check: re-import a GLB and check what Godot will get. See --help."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from blendkit import cli

HELP = """\
Imports the GLB into an empty scene, armatures in their rest pose and no action playing, and
reports what came back: triangles, dimensions (m), ground z and top z (the lowest and highest
points), materials and image sizes, plus facts from the GLB's JSON. Exits 1 when a check fails:
  - triangles over --budget;
  - height (z) more than 1% off --height;
  - lowest point further than 1 mm from z 0 (with --pivot top, the highest point: a fixture
    hung from its mount);
  - a node with scale != 1;
  - a double-sided material (backface culling off: Godot draws both sides);
  - a normal-mapped primitive without tangents.
To compare against the source objects as well, call blendkit.export.check_glb(path, objects)
from the build script, right after export_glb.

examples:
  blender-dev export-check crate.glb --budget 3000 --height 0.9
  blender-dev export-check chandelier.glb --pivot top   # hangs down -Z from its mount
"""


def main():
    """Checks the GLB and exits 1 if a check fails."""
    p = cli.parser("blender-dev export-check", "Re-import a GLB and check it.", HELP)
    p.add_argument("file", help="the .glb to check")
    p.add_argument("--budget", type=int, metavar="TRIS", help="triangle budget")
    p.add_argument(
        "--height", type=float, metavar="M", help="expected height in metres"
    )
    p.add_argument(
        "--pivot",
        choices=("bottom", "top"),
        default="bottom",
        help="the point at z 0: the lowest (bottom, the default) or highest (top)",
    )
    args = cli.parse(p)
    cli.need_blender(__file__)
    from blendkit import export, scene

    if not os.path.isfile(args.file):
        cli.fail("no such file: %s" % args.file)
    scene.reset()
    result = export.check_glb(
        args.file, budget=args.budget, height=args.height, pivot=args.pivot
    )
    found, facts = result["found"], result["facts"]
    print(
        "triangles %d, size %s m, ground z %.4f m, top z %.4f m"
        % (found["triangles"], found["dimensions"], found["ground_z"], found["top_z"])
    )
    print("materials %s" % (", ".join(found["materials"]) or "none"))
    print(
        "images %s" % (", ".join("%dx%d" % tuple(s) for s in found["images"]) or "none")
    )
    print(
        "double-sided %s; nodes scaled %s; normal-mapped without tangents %d"
        % (
            facts["double_sided"] or "none",
            facts["scaled_nodes"] or "none",
            facts["missing_tangents"],
        )
    )
    for problem in result["problems"]:
        print("FAIL: %s" % problem)
    print("RESULT: %s" % ("PASS" if result["ok"] else "FAIL"))
    sys.exit(0 if result["ok"] else 1)


if __name__ == "__main__":
    main()
