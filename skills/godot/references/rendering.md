# Rendering

Lights, materials, shaders and the environment in 3D. Judge a look only from a drawn run that has settled ([verify.md](verify.md)). The 2D canvas is in [2d-rendering.md](2d-rendering.md).

## Renderers

`rendering/renderer/rendering_method` is `forward_plus` (desktop, every feature), `mobile`, or `gl_compatibility` (old hardware and the web, fewest features). Check a feature's renderer support before building on it. For example, Compatibility doesn't draw `AreaLight3D` shadows (4.7). Measure cost on the target hardware's renderer.

## Materials and meshes

- `material_override` replaces every surface's material. `set_surface_override_material(i, m)` replaces one surface's.
- Visibility ranges (`visibility_range_begin` and `_end`) give manual LOD and cut-off by distance. Imported meshes also get automatic LOD ([assets.md](assets.md)).
- **MultiMesh** draws thousands of copies in one call, but is culled and faded as a single unit, using its whole AABB. Split a MultiMesh that spreads across a map into spatial cells of about 16 m.

## Lighting and environment

- **Light cost**: omni and spot lights are cheap, while `AreaLight3D` (4.7) adds Forward+ cost to every object it touches. Keep shadow-casting lights few, and give carried lights a short range.
- **Global illumination**: LightmapGI is baked, cheapest at runtime, and static. VoxelGI is a baked volume. SDFGI is dynamic and costs 1.6 to 1.9 ms a view (4.7, desktop GPU). SDFGI ignores the environment's ambient light, so fill must come from the sky's radiance.
- **Glow** blends with Screen by default from 4.6 (it was Soft Light). A project migrated from an earlier version can look different until this is set back.
- **Reflection probes**:
  - A probe renders once, one face a frame, and only when it's in view. Until then the room shows the fallback, and a shot taken then reads cold or blue.
  - A probe's `blend_distance` band at the box faces means walls, floors and ceilings take almost none of their own probe. Use blend 0 when the box matches the room.
  - Probes capture lights whose `layers` match their `cull_mask`. Put lights the player carries on a layer that no probe captures.
  - Mirror-smooth surfaces (roughness about 0.03) point-sample glints into the capture, and the blurred mips then wash the whole room pale. Keep wet surfaces at roughness 0.16 or above.
  - In dark ambient light, specular occlusion removes most reflections, and SSR adds little. Polished or wet materials there turn it off: `disable_specular_occlusion` on a `StandardMaterial3D`, `render_mode specular_occlusion_disabled` in a shader.

## Anti-aliasing

FSR2 shimmers on high-contrast, sub-pixel, alpha-cut edges such as foliage. TAA shimmers less but is softer. Alpha-to-coverage needs MSAA. The choice is the human's (`game-dev`'s art doc).

## Shaders

- **The shader language is Godot's, not GLSL.** Start with `shader_type spatial;` (or `canvas_item`, `particles`, `sky`, `fog`), then a `render_mode` line. Share code through `#include "res://….gdshaderinc"`.
- **Uniforms**: colour uniforms take `source_color`, and the screen is read through `uniform sampler2D screen_tex : hint_screen_texture;` (3.x's `SCREEN_TEXTURE` is gone). Filter and repeat hints go on the sampler uniform. `group_uniforms` arranges them in the Inspector.
- `varying` passes values from `vertex()` to `fragment()`, and `MODEL_MATRIX` takes model space to world space.
- **Validate a shader in a drawn run.** A headless run compiles it but can't show it.

## Cameras and capture

- Capture a frame only after it's drawn: `await RenderingServer.frame_post_draw`, then `get_viewport().get_texture().get_image()`. A capture taken in `_ready()` is black or stale.
- A headless viewport can come out a different size from a windowed one. Set the window size for shots.

**Camera3D**: a `SpringArm3D` keeps a third-person camera out of walls; its `margin` and the camera's near plane decide how close it gets. Follow smoothing and framing are `game-dev`'s feel; physics interpolation is in [physics.md](physics.md).

## Traps

- **`ALPHA` in a spatial shader** moves the material to the transparent pass, which loses shadows, SSAO, depth sorting and motion vectors. Cut-outs use `ALPHA_SCISSOR_THRESHOLD` instead.
- **`VISIBILITY_RANGE_FADE_SELF`** moves a fading instance into the transparent pass. A shader that writes `ALPHA` then overrides the fade, so both LODs draw whole, unsorted and without motion vectors, and flicker under FSR2 and TAA. Dither the crossfade in the opaque pass instead.
- **Reflection atlas**: `rendering/reflections/reflection_atlas/reflection_count` defaults to 64 probes per scenario, shared by every camera. Going over it crashes (`reflection_probe_instance_end_render`). A hidden probe still holds its slot. Free the slot with `set_base(RID())`, keep live only the probes of the area being drawn, and guard the count. `instance_set_scenario(RID())` also frees the slot but leaves a probe that's mid-render on the render list, which crashes with `scenario is null`.
- **`get_base()`** returns `RID(0)` for `ReflectionProbe` and `Light3D` nodes, which set their base through the `RenderingServer` directly, so a save-and-restore of the base kills the node for good. Re-create the node with `duplicate()` in place, and check that it renders again.
- **MultiMesh with motion vectors** double-buffers its instances. Calling `multimesh_set_mesh` and then writing per-instance data leaves an empty buffer, and the instances vanish. Write the buffer back whole after a mesh swap (`mm.buffer = mm.buffer`).
- **Depth fade against the sky**: the sky's cleared depth reads as solid, so a fade shader treats the sky as a wall right behind the surface. Treat cleared depth as infinitely far.
- **Built-in samplers** such as `TEXTURE`, passed into a shader function, compile in the editor but error in headless runs. Sample in the main function and pass the colour.
- **`TIME`** wraps at 3600 seconds by default (`rendering/limits/time/time_rollover_secs`).
