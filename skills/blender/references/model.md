# Model

Building an asset from scratch, or fitting and kitbashing pack models. Agents build well from structured parts: primitives, profiles and modifiers placed by numbers. They build badly by pushing vertices into organic forms; an agent can match an outline and still not make a model that looks designed.

## What to build here

- **Build**: hard-surface and man-made things: crates, barrels, pipes, furniture, lamps, doors, machines, kit pieces (walls, floors, trims), blockouts, and kitbashes of pack parts.
- **Get elsewhere**: creatures, characters, faces, plants, cloth, sculpted organic forms. Report that the asset should come from Tripo (the `asset-pipeline` skill) or a pack, then refine it with refine.md.
- **A generated hard-surface model** (a Tripo vehicle, machine or building) is built here, not repaired: import it beside the build as the size and shape reference, and match it part by part.

## Steps

1. **Describe it in parts.** Before any code, write the asset as a few simple primitives with dimensions read from the concept's orthographic views: "a 0.9 × 0.6 × 0.45 m box, four 0.05 m legs, a 0.04 m lid inset 0.02 m".
2. **Block out** at real size, beside a 1.8 m scale figure, with no bevels or detail.
3. **Pass the silhouette.** Render front and side views at the concept's framing and compare them view by view, as measurements. Nothing gets detail until the silhouette matches.
4. **Build the forms**, then the detail, with a sheet after each stage (verify.md).
5. **Finish**: materials, UVs if it takes textures (materials.md), export (export.md).

## Building

- **Shapes**: `blendkit.shapes` builds the common parts (its docstrings list them). Lathe what turns (bottles, lamp bases, finials), extrude a profile for what runs (mouldings, trims, rails), sweep a section along a path for tubes and frames.
- **Modifiers** stay live on the build and are applied at export. The stack order is Mirror → Array → Solidify → Boolean → Bevel → Weighted Normal, with Triangulate last at export.
- **Apply scale** before bevel, boolean or solidify: non-uniform scale skews them.
- **Mirror** about the asset's centre, not a part's own origin, with clipping on.
- **Booleans**: the cutter is closed and reaches past the surface on both sides; use the Exact solver; cutters live hidden in their own collection.
- **Bevels**: bevel every hard edge 0.5–2% of the part's size, the same width across the asset. Then use Weighted Normal (Face Area, Keep Sharp), so flats shade flat and the gradient sits in the bevel.
- **Round parts**: segment count follows on-screen size: bolts and small handles 6–8, handles and pipes 12–16, barrels and hero curves 24–32.
- **Geometry or texture**: what breaks the silhouette is geometry; surface detail (panel lines, grain, small bolts seen face-on) goes in the texture or a normal map.
- **Hidden faces**: delete faces nobody sees (a prop's underside on the floor, faces buried inside another part). Parts may intersect on a static prop.

## Kit pieces

Snap a modular piece's dimensions to the project's grid, put its pivot at a grid corner, and make sure neighbouring pieces meet without gaps or overlaps. Check this by rendering two pieces placed side by side.

## Fitting pack models

1. Import the pack model with `blendkit.normalize`, joining its parts where they share a material.
2. Normalise, as [refine.md](refine.md#3-normalise)'s step 3.
3. Rebuild its materials to the project's conventions: its named slots or palette.
4. Strip what the game doesn't use: hidden helpers, cameras, lights, unused UV maps and materials.
5. Record its source and licence where the project's spec says.

Kitbashing combines pack parts the same way: each part normalised first, then placed by numbers.
