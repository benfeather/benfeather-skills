# dev-runtime

## Purpose

The library the engine tools share, so that their runs count against one machine budget: the engine slot pool, the GPU lease, memory admission and caps, jobs and workspace facts.

## Not its job

- **Anything specific to one engine:** the engine's own tool (godot-dev, blender-dev).
- **A command-line surface of its own:** it is a library the tools import, and agents run the tools.
- **Git change facts:** change sets, source marks and what a commit hook runs; godot-dev, their one user, keeps them (#350). Jobs take a tool's provenance and seal hooks instead.
- **Engine-specific leases:** what a checkout lease guards (godot-dev's import cache) is the tool's. Admission only sets a caller's lease down for the GPU and hands it to what runs inside.
