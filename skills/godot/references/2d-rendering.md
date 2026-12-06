# 2D rendering

The canvas, 2D lights, `canvas_item` shaders and pixel art.

## The canvas

- **Draw order**: a higher `z_index` draws in front; within one z, tree order decides; a Y-sorted parent orders its children by Y. `CanvasLayer` draws its children on a separate layer, which suits the HUD (layer 1 or above) and backgrounds (a negative layer). A `CanvasLayer` ignores the `Camera2D` and its zoom unless `follow_viewport_enabled` is on.
- **Parallax**: use `Parallax2D` (4.3+), which replaces `ParallaxBackground` and `ParallaxLayer`, with a `scroll_scale` per layer and `repeat_size` for tiling.
- **`CanvasModulate`** tints the whole canvas, which suits a day-night cycle or darkness under 2D lights.
- **Many sprites**: since 4.4 every renderer batches 2D, so sprites sharing a texture draw in few calls. Thousands of `Sprite2D` nodes still cost CPU per node; a `MultiMeshInstance2D` or drawing in `_draw()` removes that. Profile first.

## Lights

`PointLight2D` and `DirectionalLight2D` light the canvas. A `LightOccluder2D`, or the occlusion layer of a `TileSet`, casts their shadows. For normal-mapped sprites, use a `CanvasTexture` with diffuse, normal and specular maps. A light's `range_item_cull_mask` and an item's `light_mask` decide which items it touches.

## Shaders

- `shader_type canvas_item;`. In `fragment()`, `COLOR` arrives as the vertex colour × modulate × the texture. Leave it or adjust it (`COLOR.rgb *= tint`). Writing `COLOR = texture(TEXTURE, UV)` drops the tint; to sample at other UVs and keep it, pass the vertex `COLOR` through a `varying` and multiply by it.
- 2D normal mapping writes `NORMAL_MAP`. `light()` runs once per light for custom lighting.
- Read the screen through a `hint_screen_texture` sampler. A `BackBufferCopy` node controls which region is copied for later readers.

## Pixel art

- **Texture filter**: set `rendering/textures/canvas_textures/default_texture_filter` to Nearest, and don't generate mipmaps for pixel art.
- **Stretch**: set `display/window/stretch/mode` to `viewport` to render at the base resolution, then scale up. Use `stretch/scale_mode` `integer` (4.2+) for crisp pixels at any window size. Choose a base resolution that divides common displays (for example 640×360 for 16:9).
- **Snapping**: turn on `rendering/2d/snap/snap_2d_transforms_to_pixel` only, to stop sprites shimmering between pixels. Turning on `snap_2d_vertices_to_pixel` as well makes motion less smooth.
- **Import**: lossless compression keeps exact colours.

## Traps

- **Snapped transforms with a smoothed camera** jitter the player against the background by a pixel. Snap the camera and its target the same way, or round the camera's final position yourself.
