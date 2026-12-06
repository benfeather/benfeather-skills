# Animation

Clips that arrive in Godot with the right names, lengths and loops.

## Clips

- **One Action per clip**, each pushed down to its own NLA track. The exporter (Actions mode) writes the active action plus the stashed ones; an unstashed action is left out.
- **Names**: clear, unique, snake_case (`idle_loop`, `walk_loop`, `attack`, `death`). A name that starts or ends in `loop` or `cycle` imports looping in Godot.
- **Loops** close: the last key repeats the first pose, and the clip's frame range ends there. The exporter's slide-to-zero option starts each clip at frame 0.
- **Frame rate**: 24 or 30 fps, the same across the project, matching Godot's import setting; nothing above 30 is worth its size.
- **Root motion or in place** is the project's choice, from its spec; keep every clip of a character the same way.

## What exports

Object transforms, pose bones and shape-key values export. Constraints, drivers, IK and control bones export only once baked into deform-bone keys (NLA bake, visual keying). Material, light and physics animation is dropped.

## GLB, not FBX

Export clips to Godot as GLB. FBX clips broke twice in Godot on a real project: the importer added an extra `Armature` node, and the rest pose was saved as the current frame. FBX comes in only as a source (Mixamo) and is converted on the way through.

## Check

- A loop's first and last frames match. Render both, or compare the pose bones' transforms at the two frames.
- In Godot, each clip plays on the imported model with the loop flag it should have.
