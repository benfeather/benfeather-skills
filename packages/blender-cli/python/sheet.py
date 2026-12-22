"""blender-cli sheet: render a review sheet of an asset to one PNG."""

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


def main():
    """Renders the sheet and prints its tile order."""
    args = cli.arguments("sheet")
    import json

    from blendkit import render, scene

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
