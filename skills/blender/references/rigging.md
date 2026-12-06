# Rigging

Armatures and skin weights that survive glTF and Godot. The audit's skin gates check the numbers; the eye checks deformation, in test poses.

## The rules

- **One skinned mesh per character** where possible: each extra one roughly doubles the skinning cost. Its only modifier at export is the Armature modifier, and its object transform is identity.
- **Weights**: no stray weights under 0.01; the audit gates the count, sum, unweighted vertices and deform-bone groups. Clean them with Limit Total (4), then Normalize All.
- **Skeleton**: one root bone at the origin, the hips under it, every bone under the root. The armature's transform is applied (scale 1, rotation 0). Bake the effect of control and IK bones into deform-bone keys (animation.md).
- **Rest pose**: a T-pose facing −Y (Godot's retargeting expects T, facing +Z), with consistent bone rolls left to right. Export from the rest pose, never a posed mesh.
- **Topology** where it bends: at least three loops at elbows and knees, loops round shoulders, hips, mouth and eyes, and poles kept out of bending areas.

## Retargeting

- **Humanoids** map onto Godot's humanoid skeleton profile (56 bones, 17 required) through a BoneMap at import, which pattern-matches English bone names. Name bones plainly (`Hips`, `Spine`, `LeftUpperArm`) for a new rig. A Mixamo rig keeps its `mixamorig:` names and maps through the project's BoneMap.
- **Mixamo clips** arrive as FBX on the X Bot and Y Bot. They are retargeted in Godot, not baked onto another rig in Blender.
- **Non-humanoids** (creatures, machines) keep their own skeleton; their clips are authored on it.

## Repairing an auto-rig

Generated rigs (Tripo's `tripo_rig_model`, auto-riggers) need repair before use. Expect, and check for:

- **Skin split at bone borders**: the mesh tears open at joints and jaws when posed. Weld first, then relax the weights across each border (a few rounds of smoothing between neighbours) until the test poses show no gaps.
- **Stale imported normals**: patches shade the wrong colour once posed. Clear custom normals and reshade.
- **Painted detail that warps**: eyes and decals painted on the texture smear across moving geometry. Model them as separate rigid parts weighted to one bone.
- **End bones in the wrong place**: feet and claws whose tip bones sit inside the geometry. Move each end bone to where the limb touches the ground.
- **Islands**: a skinned body that must stay closed is one manifold island after repair.

## Check

1. The audit's skin gates pass.
2. Render the sheet in test poses: an arm raised 90°, a knee bent 120°, the spine twisted 45°, the jaw open, plus each creature's extreme. Look for collapsing joints, candy-wrapper twists, pinching, and gaps.
3. A walk or idle clip, rendered at its extreme frames, shows no stretched or torn skin.
