"""blender-cli audit: numeric QA of a game asset, PASS/FAIL per gate. See --help."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from blendkit import cli

HELP = """\
Measures the asset's mesh objects (every mesh outside the SRC collection that isn't a bone's
custom shape, or --objects) and prints a gate table, then one line of numbers per object. Exits 1 when any gate fails, 0 when
all pass. Topology is measured on a welded world-space copy of each evaluated mesh (what the
exporter writes), so glTF seam splits don't count as holes.

The finish audit runs on the exported .glb, which imports fresh: what the engine gets. A .blend
shows the build, and may pass where its export fails; the audit says so when given one (the JSON's
"source" is "blend" or "export"). From a build script, blendkit.export.audit_glb(path, **options)
does the same right after export_glb.

Each gate reads PASS, FAIL or SKIP. SKIP is a costly gate not measured on meshes this big: it
doesn't fail the audit, and RESULT names it after "not measured".

gates (name: what fails it):
  units                 scene not metric at unit scale 1
  transforms            an object with rotation, scale != 1 or a negative determinant
  ground_z              lowest point further than 1 mm from z 0; with --pivot top, the
                        highest point (a fixture hung from its mount, hanging down -Z)
  non_manifold          edges with one face (open) or more than two, after welding
  loose                 vertices without edges, edges without faces
  zero_area             faces with (almost) no area
  doubled_verts         vertices welding would merge (not gated for .glb/.gltf input)
  inconsistent_normals  manifold edges whose two faces wind the same way (a flipped face)
  inside_out            closed islands whose normals point inward (negative volume)
  crumbs                islands under 0.1% of the mesh's area (floating bits)
  coplanar_overlaps     faces in one plane that overlap (z-fighting); all objects together;
                        "skipped (N faces)" over 100k
  folds                 edges whose two faces' normals differ by more than --fold-angle
                        (default 150 deg): a face folded back on its neighbour. Edges marked
                        sharp are excused (counted in detail); flipped faces and seam splits
                        are other gates' business and don't count
  self_intersections    faces of one connected island that pass through each other and share
                        no vertex; pairs between separate islands (parts pushed into each
                        other) are counted in detail, not gated; "skipped (N faces)" over 100k
  uv_present            a mesh without a UV map
  uv_overlap            more than 1% of covered texels covered twice (mirrored UVs count)
  uv_outside            UV corners outside 0-1
  texture_coverage      over 0.5% of the base colour texels inside the UV islands near-black
                        (brightest channel under 0.02 as stored) or blank (alpha under 0.004,
                        unless the image's alpha is wired: a cut-out); "n/a" without a base
                        colour image; sampled at up to 1024 texels a side
  texel                 (with --texel) an island's density outside the target +-20%
  empty_slots           an empty material slot, or a mesh with no material
  non_principled        a material whose output isn't fed by a Principled BSDF
  colour_spaces         an image in the wrong colour space: base colour and emission sRGB,
                        everything else (normal, ORM, roughness, metallic, AO) Non-Color
  image_pot             an image side that isn't a power of two
  image_max             (with --texture-max) an image side over the limit
  missing_images        an image node without an image, or its file missing
  backface_culling      a material with backface culling off (Godot then draws both sides)
  weights               (skinned meshes) verts unweighted, over 4 influences, not summing
                        to 1, or weighted to non-deform bones
  budget                (with --budget) total triangles over the budget
  symmetry              (with --symmetric) a vertex whose mirror image about --symmetry-axis = 0
                        (world) lies further than --symmetry-tol (default 0.005 m) from the
                        surface; value is the max, detail the 95th percentile; all objects
                        together, so separate left and right parts count

locations: folds, self_intersections, texture_coverage and symmetry also report up to 5 worst
world-space points (x, y, z in m, kept at least 5% of the asset's diagonal apart). The text lists
them for failing gates under "where"; the JSON has them in every gate's "locations" (empty for
the other gates). blender-cli sheet --focus-from-audit renders close-ups of them.

numbers per object: triangles, vertices, islands, n-gons, custom normals, rotation, scale, UV
maps and islands, texel density min-max (median) px/m at the base colour texture's size.

examples:
  blender-cli audit crate.blend --budget 3000 --texel 512 --texture-max 1024
  blender-cli audit crate.glb --skip uv_overlap --json audit.json
  blender-cli audit chandelier.glb --pivot top   # origin at its ceiling mount
  blender-cli audit robot.glb --symmetric --json audit.json   # left/right parts must match
  blender-cli sheet robot.glb review.png --focus-from-audit audit.json --focus-only
"""


def main():
    """Audits the file and exits 1 if a gate fails."""
    p = cli.parser(
        "blender-cli audit", "Numeric QA of a game asset in a .blend or .glb.", HELP
    )
    p.add_argument("file", help="the .blend, .glb or .gltf to audit")
    p.add_argument(
        "--objects", nargs="+", metavar="NAME", help="audit only these objects"
    )
    p.add_argument(
        "--budget", type=int, metavar="TRIS", help="triangle budget for all objects"
    )
    p.add_argument(
        "--texel", type=float, metavar="PX_PER_M", help="target texel density"
    )
    p.add_argument(
        "--texture-max", type=int, metavar="PX", help="largest allowed image side"
    )
    p.add_argument(
        "--texture-size",
        type=int,
        metavar="PX",
        help="texture size for texel density (default: the base colour image's, else 1024)",
    )
    p.add_argument(
        "--fold-angle",
        type=float,
        default=150.0,
        metavar="DEG",
        help="normal difference that makes an edge a fold (default 150)",
    )
    p.add_argument(
        "--symmetric",
        action="store_true",
        help="gate mirror symmetry (the asset should be left/right symmetric)",
    )
    p.add_argument(
        "--symmetry-axis",
        choices=("x", "y"),
        default="x",
        help="mirror about the world plane AXIS = 0 (default x: left/right)",
    )
    p.add_argument(
        "--symmetry-tol",
        type=float,
        default=0.005,
        metavar="M",
        help="largest distance from a vertex's mirror image to the surface (default 0.005 m)",
    )
    p.add_argument(
        "--pivot",
        choices=("bottom", "top"),
        default="bottom",
        help="the point ground_z holds at z 0: the lowest (bottom, the default) or the "
        "highest (top, for a hung fixture)",
    )
    p.add_argument(
        "--skip",
        nargs="+",
        default=[],
        metavar="GATE",
        help="gates not to apply (self_intersections, texture_coverage and symmetry "
        "aren't measured then)",
    )
    p.add_argument(
        "--json", metavar="OUT", help="also write the full report as JSON to OUT"
    )
    args = cli.parse(p)
    cli.require_blender(p)
    import json

    from blendkit import audit, scene

    if not os.path.isfile(args.file):
        cli.fail("no such file: %s" % args.file)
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
