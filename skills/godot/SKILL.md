---
name: godot
description: 'Builds games in Godot 4. Load when working in a Godot project (a `project.godot`, `.gd` or `.tscn` file), before reading or editing files: GDScript, scenes and resources, imports, export, running the engine, or the editor.'
---

# Godot

Games made in Godot 4.7 with GDScript, 3D first, with separate 2D docs. A fact marked `4.6+` holds from that version on; one marked `4.7` was seen on that version. Check the project's `config/features` in `project.godot` before relying on it.

## How the work runs

- **The project's rules win.** Read the project's AGENTS.md first. Follow its visual review rules before making captures or judging the look. Where it names a dev CLI, MCP tools, a gate or a test runner, use them. `godot-cli` is the fallback, and it works on any project.
- **Run Godot through `godot-cli`**, from the project's install: `bunx --no-install godot-cli <command>` (a project without it runs `bun add -d @benfeather/godot-cli`; plain `bunx` fetches an unrelated npm package). Every `godot-cli` command in this skill runs so. `godot-cli help` lists every command, and each command's `--help` is its documentation. In a fresh clone or worktree, run `setup` first, then `doctor`. Gitignore `addons/godot_cli_mcp/` (the line `/addons/godot_cli_mcp`) when setup's `extension.health.next` says to, as setup writes it in each checkout.

  Its commands cover the engine, imports, type checks, tests, scenes (`inspect`, `shot`, `views`, `walk`, `movie`, `trace`, `rig`, `clips`, `placement-audit`, `bench`) and images (`stats`, `diff`, `crop`, `sheet`): reach for one before writing a script, and when one falls short, say what it lacked in the report. A GLB's contents are `blender-cli inspect`'s.

- **Every run holds leases** from pools that every agent on the machine shares with `blender-cli`: a slot of the checkout's engine pool, a claim on the engine memory, and, for a drawn run, a slot of the GPU lease. `godot-cli doctor` prints each pool, who holds it and who waits. A run queues until its leases are free, and one that grows past its claim while the machine is under the memory floor is stopped `LOW_MEMORY`. Keep the queue moving: draw only for a picture or a frame time (logic, physics and parse checks run headless); take every shot, angle and variant in one run that quits as soon as it has them; pass `--timed` only when the result is a frame time, as it takes the whole card; close an editor started with `--render gpu` as soon as its work is done, as it refuses every timed run until then; and leave `ENGINE_RUNTIME_GPU_SLOTS` unset, as a lower value holds up every run behind yours.
- **A drawn run, or one that may outlast the shell's time limit, is a job**: `godot-cli job start "<operation>" -- <its arguments>` returns an ID at once and holds the run's place in the queue however long it waits, then `godot-cli job wait ID` blocks until it settles. A wait gives up after 540 s with `JOB_WAIT_TIMEOUT`, so set the shell's timeout above that and wait again.
- **Code that runs inside Godot is GDScript**, a one-off probe included. The rules for scripts and tools cover only code outside the engine.
- **The editor runs godot_mcp_toolkit** in every project: [references/editing.md](references/editing.md).
- **Neighbouring skills**: design questions (rules, levels, feel, specs) go to `game-dev`, GDScript style to `coding-standards`, and model authoring up to the GLB to `blender`.

## Load by task

Always load [references/workflow.md](references/workflow.md) and [references/verify.md](references/verify.md), then:

- Changing a scene, resource or project setting: [references/editing.md](references/editing.md).
- A new system, a refactor, or deciding where code lives: [references/architecture.md](references/architecture.md).
- Tests, debug commands or scenarios: [references/testing.md](references/testing.md).
- Bringing in models, textures, audio or animation files: [references/assets.md](references/assets.md).
- Bodies, collisions, queries or navigation: [references/physics.md](references/physics.md).
- Lights, materials, 3D shaders, environment, LOD or the look of a scene: [references/rendering.md](references/rendering.md).
- Before and after shots of a look change, or reviewing a whole map along a camera path: [references/captures.md](references/captures.md).
- Props placed by hand or scattered by code, to find the ones that float or clip: [references/placement.md](references/placement.md).
- Frame time, stutter, hitches or large counts: [references/performance.md](references/performance.md).
- Animation players and trees, tweens, skeletons, IK or retargeting: [references/animation.md](references/animation.md).
- Menus, HUD, Control layout, focus, themes, or input of any kind: [references/ui.md](references/ui.md).
- Cameras: [references/rendering.md](references/rendering.md) for 3D, [references/2d-world.md](references/2d-world.md) for 2D. How a camera should follow and frame is `game-dev`'s feel.
- Buses, players, music or spatial sound: [references/audio.md](references/audio.md).
- Networking, RPCs, spawners, synchronizers, or late joiners: [references/multiplayer.md](references/multiplayer.md).
- Saves, settings files or user data: [references/persistence.md](references/persistence.md).
- Builds, export presets, packs or Steam: [references/export.md](references/export.md).
- A 2D game: [references/2d-world.md](references/2d-world.md) for TileMapLayer, bodies, navigation and cameras; [references/2d-rendering.md](references/2d-rendering.md) for canvas, lights, shaders and pixel art.

## Traps

Engine behaviour that surprises lives in a **Traps** section at the end of the doc it belongs to, marked with a version where the behaviour is version-specific. When you confirm a new trap that any project could hit, add it there.

The work is done when [references/verify.md](references/verify.md)'s finish holds and its report is written.
