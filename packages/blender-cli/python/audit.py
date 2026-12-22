"""blender-cli audit: numeric QA of a game asset, PASS/FAIL per gate."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from blendkit import cli


def main():
    """Audits the file and exits 1 if a gate fails."""
    args = cli.arguments("audit")
    import json

    from blendkit import audit, scene

    scene.load(args.file)
    try:
        objects = scene.asset_objects(args.objects)
    except KeyError as error:
        cli.fail(str(error))
    if not objects:
        cli.fail(
            "%s has no mesh objects outside SRC and its bones' custom shapes"
            % args.file
        )
    export = args.file.lower().endswith((".glb", ".gltf"))
    report = audit.audit(
        objects,
        budget=args.budget,
        texel=args.texel,
        texture_max=args.texture_max,
        texture_size=args.texture_size,
        skip=set(args.skip),
        fold_angle=args.fold_angle,
        symmetric=args.symmetric,
        symmetry_axis=args.symmetry_axis,
        symmetry_tol=args.symmetry_tol,
        seams_split=export,
        pivot=args.pivot,
    )
    report["file"] = os.path.abspath(args.file)
    report["source"] = "export" if export else "blend"
    if not export:
        print(
            "NOTE: this audits the .blend, not the export. The finish needs the exported .glb "
            "audited: run this on it.\n"
        )
    print(audit.format_report(report))
    if args.json:
        with open(args.json, "w") as file:
            json.dump(report, file, indent=2, default=str)
    sys.exit(0 if report["ok"] else 1)


if __name__ == "__main__":
    main()
