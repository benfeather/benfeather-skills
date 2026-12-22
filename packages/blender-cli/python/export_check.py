"""blender-cli export-check: re-import a GLB and check what Godot will get."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from blendkit import cli


def main():
    """Checks the GLB and exits 1 if a check fails."""
    args = cli.arguments("export-check")
    from blendkit import export, scene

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
