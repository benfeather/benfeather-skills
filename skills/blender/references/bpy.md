# bpy

How to write Blender Python that runs first time and does what it says. Most failed agent scripts fail on API drift: the model recalls an older Blender than the one installed (3DCodeBench, BlenderGym). Code that runs can still do nothing: an operator returning `{'FINISHED'}` proves nothing happened.

## The installed version decides

- Check `bpy.app.version` first.
- Look the API up rather than recall it: `dir()`, `obj.bl_rna.properties`, an enum's `enum_items`, `bpy.ops.<op>.get_rna_type().properties`, `poll()`. The docs for the running version are at `https://docs.blender.org/api/<major.minor>/`; on a machine with the Blender MCP server, `blender-mcp-call guide` names a local copy.
- Traps between versions that bite asset scripts:

| Since | Change                                                                                                                                                                                                                                                                                |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 4.0   | Principled BSDF sockets renamed: `Emission Color` (its `Emission Strength` defaults to 0), `Specular IOR Level`, `Subsurface Weight`, `Transmission Weight`, `Coat Weight`, `Sheen Weight`                                                                                            |
| 4.1   | `use_auto_smooth` and `auto_smooth_angle` gone: `bpy.ops.object.shade_smooth_by_angle(angle=…, keep_sharp_edges=True)` writes sharp edges, `shade_auto_smooth` adds a Smooth by Angle modifier; custom normals always apply; `calc_normals_split()` gone (read `mesh.corner_normals`) |
| 4.2   | `blend_method` and `shadow_method` → `surface_render_method`; add-ons became extensions                                                                                                                                                                                               |
| 5.0   | EEVEE's engine id is `BLENDER_EEVEE` (it was `BLENDER_EEVEE_NEXT` in 4.2–4.5); `material.use_nodes` deprecated (new materials come with Principled and an output); `action.fcurves` gone (channel bags; `keyframe_insert` still works); Boolean solver `FAST` → `FLOAT`               |
| 5.2   | Geometry Nodes modifier inputs at `mod.properties.inputs.<identifier>.value`                                                                                                                                                                                                          |

## References and data

- Keep the reference `new()` returns. Blender renames a clash to `name.001`, so a lookup by the name you asked for finds the wrong datablock.
- Iterate over a copy (`list(obj.modifiers)`, `bpy.data.objects[:]`) when the loop adds or removes.
- Refetch references after `mode_set`, `remove` or an undo; a freed reference crashes Blender.
- A new datablock needs a user (an object linked into a scene collection, or `use_fake_user`) or saving drops it.
- Use blendkit's helpers over raw bpy: `scene.evaluated` reads geometry after modifiers, `materials.principled` and `materials.node` set Principled inputs and find nodes by type (`diffuse_color` only tints the viewport), and `render.use_engine` sets the engine.

## Operators

Prefer the data API and bmesh: they ignore selection and mode, and run hundreds of times faster (600 objects: 4.16 s through `primitive_monkey_add`, 0.015 s through `objects.new`). Where only an operator does the job (remesh, bake, UV unwrap, export), run it through `blendkit.scene.operator` (and edit-mode work inside `blendkit.scene.edit_mode`), then verify its effect: a face count changed, a file was written, an image has non-black pixels.

## The build script

```python
# Builds <asset> from <source>, headless:
#   blender-dev run path/to/build_<asset>.py -- <source> <out.glb> <out.blend>
# <Brief in numbers: size, budget, texture size, texel density, pivot.>
```

- The header carries the exact command and the brief, and the constants sit at the top.
- It owns what it makes (`blendkit.scene` tags it, and a rerun clears only tagged objects); the source sits untouched in the hidden `SRC` collection.
- It saves the `.blend` and writes the export itself.
- **Rerun test**: run it twice; object, mesh and material counts match, no `.001` names appear, and the export's bytes match. Bytes that differ with the same geometry mean a step numbered elements by pointer (bmesh's extrude does, and later steps pass the order on): call `blendkit.order.by_position` on the mesh after that step (`reduce.decimate_to` already does).

## Headless traps

- A scene with no world renders black, and magenta means a missing image: give review renders a world and pack or save every image.
- Headless Blender renders fine, through EEVEE or Cycles; only live MCP requests need an open Blender. EEVEE and Workbench draw on the GPU, so their scripts run with `--gpu`.

## When a script fails

Read the whole traceback and fix its cause. `MEMORY_LIMIT` means the run outgrew its cap: look for what grows without end before raising it. A rerun of a failed approach unchanged is no new attempt: change the approach, and count it toward [verify.md](verify.md#finish)'s stop rule. After a crash or timeout, inspect the files again before rerunning: the state is whatever was last saved.
