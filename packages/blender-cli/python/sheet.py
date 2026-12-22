"""blender-cli sheet: render a review sheet of an asset to one PNG. See --help."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from blendkit import cli

FOCUS_VIEWS = (
    "front",
    "left",
    "top",
    "3q_front",
    "3q_back",
)  # keep in step with blendkit.render
VIEWS = ("front", "back", "left", "right", "3q_front", "3q_back", "top", "low")
MODES = ("material", "clay", "wireframe", "uv", "silhouette")
HELP = """\
Renders the asset's mesh objects (every mesh outside SRC that isn't a bone's custom shape, or
--objects) headless and tiles the renders into one PNG: one row per mode, one column per view, in
the order given, with 2 px grey gaps. A --reference image (a concept or turnaround) takes the
first row, fitted to the sheet's width and at most two tiles high. Each tile is labelled with its
view (and the first with its mode), and the tile order is printed.

views (camera framing the objects' bounds), named for the subject's own sides as a turnaround
and Tripo name them, for an asset facing -Y with +Z up (as blendkit.normalize leaves it):
  front back left right   orthographic, to match a concept turnaround: left is the subject's own
                          left side (seen from +X, its front toward the tile's left), right its
                          own right (from -X)
  top                     orthographic, front at the bottom of the tile
  3q_front 3q_back        perspective three-quarter views from above: 3q_front the front and its
                          own left (from +X -Y), 3q_back the back and its own right (from -X +Y)
  low                     perspective from below the front, where bake artifacts hide

modes:
  material     the asset's own materials, grey world and a fixed key and rim light
  clay         grey matte everywhere: judge form and shading, not texture
  wireframe    clay with dark wires over it: judge topology and density
  uv           a colour grid on the active UV map: stretching shows as uneven squares
  silhouette   flat black on white: judge the read at a distance

Renders with EEVEE (BLENDER_EEVEE), falling back to Cycles at 16 samples if EEVEE fails. Views
are tiles of width / views px; keep the sheet near 1600 px wide so it stays readable.

close-ups: --focus REGION... renders a sheet around each region after the full one, written beside
OUT as OUT_focus1.png, OUT_focus2.png... (rows modes, columns --views, default front left top
3q_front 3q_back; --focus-only skips the full sheet). A region is
  top-front-left   a named part: sides joined by "-" among left (+X) right (-X) front (-Y) back
                   (+Y) bottom top, the subject's own sides as the views name them, each the
                   outer 35% of the bounds on that side; or centre
  0.5,0.4,0.6      a world point (m): the frame spans 10% of the asset's diagonal either side
  -.2,0,.5,.2,.1,.7  a world box x0,y0,z0,x1,y1,z1 (m)
--focus-from-audit audit.json takes the worst locations of the failing gates in a report
blender-cli audit --json wrote (at most 6 close-ups, the worst of each gate first), named for their gate.
Orthographic views (front, left...) can be hidden behind other parts; the three-quarter and
low views come in close, so look from several. Each close-up's centre is printed.

examples:
  blender-cli sheet crate.blend review.png
  blender-cli sheet robot.glb zoom.png --focus top-front 0.1,-0.3,1.2 --modes clay wireframe
  blender-cli sheet robot.glb zoom.png --focus-from-audit audit.json --focus-only
  blender-cli sheet crate.glb review.png --reference concept.png --views front left 3q_front
  blender-cli sheet crate.blend uv.png --modes uv --views front 3q_front 3q_back --size 1200
"""


def main():
    """Renders the sheet and prints its tile order."""
    p = cli.parser(
        "blender-cli sheet", "Render a review sheet of an asset headless.", HELP
    )
    p.add_argument("file", help="the .blend or model file to render")
    p.add_argument("out", help="the PNG to write")
    p.add_argument(
        "--reference", metavar="PNG", help="a concept image for the first row"
    )
    p.add_argument(
        "--views",
        nargs="+",
        choices=VIEWS,
        metavar="VIEW",
        help="views, columns left to right (default: all: %s; close-ups: %s)"
        % (" ".join(VIEWS), " ".join(FOCUS_VIEWS)),
    )
    p.add_argument(
        "--modes",
        nargs="+",
        choices=MODES,
        default=["material", "clay", "wireframe"],
        metavar="MODE",
        help="modes, rows top to bottom (default: material clay "
        "wireframe; all: %s)" % " ".join(MODES),
    )
    p.add_argument(
        "--size",
        type=int,
        default=1600,
        metavar="PX",
        help="sheet width (default 1600)",
    )
    p.add_argument(
        "--objects", nargs="+", metavar="NAME", help="render only these objects"
    )
    p.add_argument(
        "--focus",
        nargs="+",
        default=[],
        metavar="REGION",
        help="also render a close-up sheet of each region (see close-ups)",
    )
    p.add_argument(
        "--focus-from-audit",
        metavar="JSON",
        help="also render close-ups of the failing gates' locations in this audit report",
    )
    p.add_argument(
        "--focus-only",
        action="store_true",
        help="render only the close-ups, not the full sheet",
    )
    args = cli.parse(p)
    cli.require_blender(p)
    import json

    from blendkit import render, scene

    for path in (
        [args.file]
        + ([args.reference] if args.reference else [])
        + ([args.focus_from_audit] if args.focus_from_audit else [])
    ):
        if not os.path.isfile(path):
            cli.fail("no such file: %s" % path)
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
    focuses = []
    lo, hi = scene.bounds(objects)
    try:
        focuses = [render.region(spec, lo, hi) for spec in args.focus]
    except ValueError as error:
        cli.fail(str(error))
    if args.focus_from_audit:
        with open(args.focus_from_audit) as file:
            focuses += render.focuses_from_audit(json.load(file))
    if args.focus_only and not focuses:
        cli.fail(
            "--focus-only needs --focus or --focus-from-audit with locations to show"
        )
    results = []
    if not args.focus_only:
        results.append(
            render.sheet(
                objects,
                args.out,
                views=args.views or VIEWS,
                modes=args.modes,
                width=args.size,
                reference=args.reference,
            )
        )
    if focuses:
        results += render.focus_sheets(
            objects,
            args.out,
            focuses,
            views=args.views or FOCUS_VIEWS,
            modes=args.modes,
            width=args.size,
        )
    for result in results:
        focus = result.get("focus")
        print(
            "%s: %s (%s, tiles %d px)"
            % (
                "sheet" if not focus else "close-up",
                result["path"],
                result["engine"],
                result["tile_px"],
            )
        )
        if focus:
            print(
                "  %s at (%s) m, frame spans %.3f m"
                % (
                    focus["name"],
                    ", ".join("%.3f" % c for c in focus["centre"]),
                    2 * focus["radius"],
                )
            )
        for i, row in enumerate(result["order"], 1):
            print("  row %d: %s" % (i, row))
        if result["blank_tiles"]:
            print(
                "warning: blank tiles (one flat colour): %s"
                % ", ".join(result["blank_tiles"])
            )


if __name__ == "__main__":
    main()
