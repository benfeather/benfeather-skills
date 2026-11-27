# dev-runtime

## Purpose

The library the engine tools share, so that their runs count against one machine budget: the engine slot pool, the GPU lease, memory admission and caps, jobs and workspace facts.

## Not its job

- **Anything specific to one engine:** the engine's own tool (godot-dev, blender-dev).
- **A command-line surface of its own:** it is a library the tools import, and agents run the tools.
