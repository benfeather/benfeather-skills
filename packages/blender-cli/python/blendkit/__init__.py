"""Helpers for headless Blender (5.1+) build and check scripts that make game assets for Godot 4.

Import the modules you need (`from blendkit import scene, repair, bake`); each imports bpy, so
they only load inside Blender. `cli` alone loads without it, so a CLI can print its --help.
"""
