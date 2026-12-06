# Assets and import

How source files become engine resources. Authoring a model up to its GLB, including the object-name suffixes that tell Godot what to build, is `blender`'s. Choosing and licensing assets is `game-dev`'s.

## How import works

- A source file (`.glb`, `.png`, `.wav`) gets a committed `.import` sidecar holding its settings, and the imported result lives in `.godot/imported/`. Change settings in the `.import` file or the Import dock, then reimport (`godot-dev import`). A file a post-import script preloads or loads is not tracked: after editing one, run `rm .tmp/godot-dev/post-import-scripts.json && godot-dev import`.
- **Judge what was imported.** Look at the `res://` scene as the import produced it. A runtime `GLTFDocument` load skips import settings and name suffixes, so a preview made that way can differ from the game.
- **Scene import settings** decide the root type, materials (embedded or extracted to `.tres`), meshes, LODs and animation. To change one mesh or clip, use the per-node options of the advanced import settings, stored in the `.import` file under `_subresources`.
- **LODs** are generated on import unless turned off. Auto LOD can break thin pieces and skinned meshes, so turn it off for those meshes.
- **Lightmaps** need UV2. Set the import's `meshes/light_baking` to Static Lightmaps (2) for meshes in baked scenes. The default, Static, generates no UV2.

## Textures

- **A headless import can't tell a texture is used in 3D**, so the next editor rewrites its `.import` and dirties the checkout. `godot-dev verify` fails each such texture and names the settings to write.
- Use power-of-two sizes for mipmapped textures. Colour maps are sRGB, and every other map is linear.

## Models

- **Vertex colours** become albedo only when the material's name ends in `-vcol`. Export the colours linear, because sRGB colours in `COLOR_0` draw too light.
- **FBX**: Godot imports FBX with ufbx. ASCII FBX clips can give one-frame bone pops that binary FBX doesn't, so convert ASCII to binary before importing.
- **Read a GLB with `blender-dev inspect`**. To edit its glTF JSON (an image URI after a texture rename, a material's factor, an extension), run [scripts/glb_json.py](../scripts/glb_json.py) `get model.glb > model.json`, edit, then `set model.glb model.json`: it keeps the BIN chunk as it was. A `.gltf` is plain JSON to edit directly. Reimport after.
- **Reimporting changes the output.** Keep the import's settings in the `.import` file, not as hand edits to the extracted resources, since a reimport overwrites those.

## Animation import

- **Import a retargeted clip at its source's frame rate** (`animation/fps`). Resampling above that blends quaternions without fixing their sign, and a bone swings about 170° for a frame.
- **Retargeting** with a `BoneMap` to a `SkeletonProfileHumanoid` moves clips between skeletons. To keep a bone's travel (a held weapon's bone, for example), these must all hold:
  - Normalize Position Tracks is off;
  - `unmapped_bones` is kept;
  - the bone exists on the target skeleton;
  - `motion_scale` is 1.0.
- **Source rests in an animated pose.** In Advanced Import Settings for the Skeleton3D, set `rest_pose/load_pose = 2` and assign a one-frame Animation of the source T-pose to `rest_pose/external_animation_library`. Leave the root bone out. Godot loads this rest before retargeting with `retarget/bone_map`.
- **Extra source bones.** Set `retarget/remove_tracks/unmapped_bones = 1` when the target lacks those bones. Keep the tracks when the target needs them.
- **Hips and leg proportions.** Retargeting scales hip height by the source and target rests. If the feet sink deeper as the pose crouches, compare the Hips origin relative to the leg joints on both models. Adjust the target Hips origin in the model to match that proportion. For residual error or ground that varies during play, use a [grounding modifier](animation.md#skeletons-and-ik).
- **Loop mode** is set in the import's per-animation options. The clip's own data doesn't decide it.
- **Check an import with `godot-dev scene rig` and `scene clips`.**

## Audio

WAV for short effects decodes cheaply. Ogg Vorbis suits music and long ambiences. Set looping and loop points in the import, not in code.

## Traps

- **Stale UIDs**: an `.import` file (often a `.glb.import`) can keep the `uid://` of an extracted resource that has since moved. Search `.import` files for the old UID after moving resources.
