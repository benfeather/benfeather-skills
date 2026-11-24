# A module moves to dev-runtime when a second tool uses it

Admission and the change set live in `dev-runtime`, because `blender-dev` takes the same slots, memory and GPU, and both tools list changed files. Reach, the verdict, outputs and argument parsing stay in `godot-dev` although `blender-dev` may want them later: with one user the shared interface would be a guess. Each moves when `blender-dev` first needs it, not before.
