---
name: blender
description: 'Makes and refines game-ready 3D assets in Blender. Use for any model, mesh or `.blend` work: refining a Tripo or pack model, modelling props, UVs, baking, rigging, animation, or exporting to an engine.'
---

# Blender

Game assets made in Blender 5.1 or newer, headless, for Godot 4 unless the project says otherwise.

## How the work runs

- **The build script is the source of truth.** Each asset is a Python script, run headless, that starts from the untouched **source** (a generated model, a pack model, or nothing) and writes the `.blend` and the export. Rerunning it gives the same result. A fix is a change to the script and a rerun, never a hand edit to the `.blend`. Versions live in git: one script and one `.blend` per asset, edited in place, never `_v2` or `_cleanup_v5` copies beside it.
- **A new model starts in the `asset-pipeline` skill**, which settles the concept, the turnaround and whether it is generated or modelled. This skill takes over at refine or model.
- **Every Blender process runs through `blender-cli`**, from the project's install: `bunx --no-install blender-cli <command>` (a project without it runs `bun add -d @benfeather/blender-cli`; plain `bunx` fetches an unrelated npm package). Every `blender-cli` command in this skill runs so. A script runs as `blender-cli run <script.py> -- [args...]`, with `--gpu` before the script when it renders or bakes on the GPU, and `blendkit` (the helper library) importable.
- **Every run holds leases** from pools that every agent on the machine shares with `godot-cli`: a slot of the repository's engine pool, a claim on the engine memory (a run is held to `BLENDER_CLI_MEMORY_GB`, default 8), and, for a run that draws (`--gpu`, `sheet`), a slot of the GPU lease. `blender-cli doctor` prints each pool, who holds it and who waits, and a run queues until its leases are free. Keep the queue moving: pass `--gpu` only for a picture or a bake; take every shot, angle and variant in one run that quits as soon as it has them; and leave the GPU lease's size (`gpuSlots` in `${XDG_CONFIG_HOME:-~/.config}/engine-runtime/config.json`, or `ENGINE_RUNTIME_GPU_SLOTS`) unset, as a lower value holds up every run behind yours. That file holds the machine's limits (`slots`, `gpuSlots`, `memoryBudgetGB`), and an `ENGINE_RUNTIME_*` variable overrides each; `blender-cli --help` lists them.
- **A drawn run, or one that may outlast the shell's time limit, is a job**: `blender-cli job start run …` (or a check) returns an ID at once and holds the run's place in the queue however long it waits, then `blender-cli job wait ID` blocks until it settles. A wait gives up after 540 s, so set the shell's timeout above that and wait again.
- **Code that runs inside Blender is Blender's Python**, against `bpy` and `blendkit`, a one-off probe included. The rules for scripts and tools cover only code outside the engine.
- **Look through checks**: `blender-cli inspect` prints a file's facts, `blender-cli audit` measures it against the gates, and `blender-cli sheet` renders a review sheet. Each one's `--help` is its documentation, and the `blendkit` modules carry their own docstrings (`blender-cli doctor` names their folder).
- **Headless `blender-cli run` is the default** for everything but the two cases below: running code, reading a scene (`inspect`, `audit`), and pictures of the model (`sheet`, or `run --gpu` with `bpy.ops.render.render(write_still=True)` for an EEVEE still).
- **A live Blender over MCP** (`blender-mcp-call guide`) is the right call only for what a headless run can't give:
  - a picture of Blender's own UI: a node tree, the UV editor, the dopesheet or graph editor, the viewport with its overlays, or the whole window (`get_screenshot_of_area_as_image`, `get_screenshot_of_window_as_image`, framed with the `jump_to_*` tools);
  - the user's open Blender, with its unsaved state, when they ask for it. A headless script writes only files the user doesn't have open.
- **`blender-cli gui [--port N] [FILE]`** opens a live Blender, or reuses the session answering on that port (`owned: false` is the user's). Reach a session on another port with `blender-mcp-call --port N`.
  - Before you finish, `blender-cli gui stop --port N` closes the Blender you started; it leaves any other session open.
  - When `gui` fails `DISPLAY_UNAVAILABLE` or times out, fall back to headless: a node tree or curves as text from a `run` script, the model through `sheet` when the project permits it and a sheet is needed.

## The project's spec

Read the project's asset spec first: its AGENTS.md points to it. It sets the style, budgets, texel density, material conventions, where build scripts, `.blend` files and exports go, the in-engine check, and what to commit. The project's rules take precedence; apply [the review rules](references/verify.md#visual-review) before any sheet or critique step in this skill. With no spec, use the defaults below and list each one you relied on in your report.

| Default        | Value                                                                                                                                                                 |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Units and axes | 1 unit = 1 m, Z up, the asset's front facing −Y (Godot's +Z)                                                                                                          |
| Origin         | bottom centre for props; a grid corner for kit pieces; the hinge for hinged parts; between the feet for characters                                                    |
| Triangles      | small prop 300–2k, medium prop or furniture 1–5k, large prop or vehicle 5–20k, hero or character 15–60k (desktop PC; aggregated guides, so treat as a starting point) |
| Textures       | 2K or less, power of two; texel density 512 px/m                                                                                                                      |
| Build scripts  | beside the `.blend`                                                                                                                                                   |

## Load by task

Always load [references/bpy.md](references/bpy.md) and [references/verify.md](references/verify.md), then:

- Refining a generated or scanned model (Tripo, Meshy, a scan): [references/refine.md](references/refine.md), [references/materials.md](references/materials.md), [references/export.md](references/export.md).
- Modelling from scratch, or fitting and kitbashing a pack model: [references/model.md](references/model.md), [references/export.md](references/export.md), and [references/materials.md](references/materials.md) once it gets textures.
- UVs, textures or baking alone: [references/materials.md](references/materials.md), [references/export.md](references/export.md).
- Rigging or skinning: [references/rigging.md](references/rigging.md), [references/export.md](references/export.md).
- Animation clips: [references/animation.md](references/animation.md), [references/export.md](references/export.md).
- A small edit to an existing asset: [references/export.md](references/export.md), plus the file for the kind of edit.
- **Reviewing a model someone else built:** [references/review.md](references/review.md) and [references/verify.md](references/verify.md) alone; you change nothing.

## The brief

Before building, settle in numbers, at the top of the build script:

- the **concept**: the turnaround sheet's path. A refine or modelling task starts only with one; ask the user for it if the brief lacks it. Small edits, and simple props built from a written spec, go without.
- the real size and what it's measured against;
- the asset class and its triangle budget, texture size and texel density;
- the pivot, and the export path.

The work is done when [references/verify.md](references/verify.md)'s finish holds, and its report is written.
