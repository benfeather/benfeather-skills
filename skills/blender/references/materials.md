# Materials, UVs and baking

What survives export to glTF and Godot, and how to bake detail from a high-poly. Helpers: `blendkit.uv`, `blendkit.bake`, `blendkit.materials`.

## What exports

The glTF exporter reads **Principled BSDF fed directly by Image Texture nodes**, optionally through Separate Color, Normal Map, UV Map or Color Attribute. Procedural textures, color ramps, mix chains and Bump nodes are lost on export, so bake them to images first.

`blendkit.bake` wires base colour, emission, normal (tangent space, OpenGL) and ORM (R AO, G roughness, B metallic) as glTF and Godot read them, and `blender-dev audit` gates their colour spaces.

- **One material per mesh** where possible: each one is a draw call. Split only for a different shader (transparent glass, emissive panels).
- **Backface culling** is off only on real two-sided cards (leaves, cloth); `blender-dev audit` gates the rest.
- **Alpha**: Opaque by default; Mask (cutoff) for cutouts; Blend only where needed, on its own mesh.
- **A constant for a uniform channel**: a material that is metallic 0 everywhere needs no metallic image.

## PBR values

- Metallic is 0 or 1, with values between only on transitions such as rust or dirt over metal.
- Non-metal base colour stays between about sRGB 30 and 240: nothing pure black or white. Metal base colour is bright, its reflectance colour.
- Roughness varies: wear, handling and grime show in roughness before colour.
- The project's art direction sets exact values; use its palette and roughness table where there is one.

## Textures

- At most the brief's limit (`audit --texture-max`). ORM can be half the base colour's size.
- Size textures from texel density: texture px = density × the asset's surface size, rounded to a power of two.
- Save every image as a PNG next to the `.blend` (JPEG only for base colour without alpha), or pack it.

## UVs

- **Seams** go on natural breaks and hidden sides. On a normal-mapped mesh, every hard edge is also a seam (Polycount); a seam needn't be a hard edge.
- **Unwrap**: `blendkit.uv.unwrap`'s smart project suits generated and organic shapes. Mark seams by angle, then use a conformal or minimum-stretch unwrap, for clean hard-surface shells. Straighten shells on man-made parts.
- **Unique UVs** for anything baked (audit gates them). Stacked shells (mirrored halves, repeated bolts) only on maps that aren't baked from geometry.
- **Texel density**: one number per project, passed to `audit --texel`; deliberate up-res areas like faces and logos are the exception.
- **Lightmap UV2**: leave it to Godot's import (Static Lightmaps) unless the spec says otherwise; Godot reads only the first two UV maps.
- **Order**: decimate, then unwrap, then bake. Decimating after unwrapping tears the UVs.

Check every unwrap on the sheet's UV checker view: even squares, no stretching, no density jumps between neighbouring shells.

## Baking from a high-poly

`blendkit.bake` sets up the Cycles bake (the low-poly triangulated as it exports, a cage, each pass routed through emission, the margin) and refuses a black image. What it leaves to you:

1. **Cage**: the smallest extrusion (`cage`) that leaves no blank or black pixels: too much catches neighbouring surfaces, too little leaves holes.
2. **Intersecting parts** are baked separately, or exploded apart (high and low by the same offset), so rays don't hit the wrong part.
3. **Check each image**: no waviness on cylinders (the low-poly needs more segments, or a cage); no seams; no stray hits from a neighbouring part.

When the high-poly's surface is lumpy where the asset should be flat, bake colour alone: a normal bake copies the lumps faithfully (refine.md's Remodel path).
