# blender-dev

Runs Blender headless under the machine's engine controls, so agents' Blender runs share the machine with their Godot runs. It carries blendkit, the Python library the `blender` skill builds and checks models with, and the skill's check scripts. It is a member of the Dotfiles TypeScript toolset (`tools/`), built by Nix and installed on PATH by Home Manager; Blender itself comes from `dotfiles.blender`.

## Use

```sh
blender-dev run build.py -- --out model.glb    # any script; blendkit is importable
blender-dev run --gpu render.py                # a script that renders or bakes on the GPU
blender-dev run --blend scene.blend fix.py     # open a .blend first
blender-dev audit model.glb --json             # the skill's checks: audit, sheet, export-check, inspect
blender-dev selftest                           # blendkit against this machine's Blender
blender-dev job start sheet model.glb          # a long run as a job, then job wait ID
blender-dev doctor                             # Blender, the limits, and who holds the slots and GPU
blender-dev --help
```

`--json` prints one result, `{version, ok, operation, jobId, data, error}`, as godot-dev does. A check's arguments all go to its script (`blender-dev sheet --help`); `run`'s own options come before the script and the script's after `--`. The text form prints Blender's output, then a line with the exit, time, peak memory, GPU and log.

`blender-dev inspect scene.blend` lists each animated object's active action and frame range, then its NLA tracks in order. It shows track mute and solo state, plus each strip's action, blend type, frame range, mute state, and influence when animated or different from 1. Use `blender-dev inspect scene.blend --json report.json` to write the same details under each animated object's `animation` key.

## Runtime

- **Slots.** Every run takes a slot of the repository's engine pool, the one godot-dev's runs take (`~/.cache/godot-dev/slots/<repo>-<hash>/`, keyed by the main checkout, so worktrees share it). Its size is `engine.slots` in the repository's `godot-dev.json`, else half the cores; `GODOT_DEV_SLOTS` overrides it. A run that waits names who holds the slots (pid, operation, job, checkout, start time) as it starts waiting, each minute and when they change. In the foreground it waits 90 s, then fails `RESOURCE_BUSY` naming them; `GODOT_DEV_SLOT_WAIT=<seconds>` waits longer, and a `job start` job waits its turn however long, logging what it waits behind in its `slot-wait` log. The GPU lease waits the same way, with a wait of its own: a GPU run may wait that long for the GPU lease and then that long again for its engine slot.
- **GPU.** A run that draws on the GPU (`run --gpu`, `sheet`, `selftest`) first takes the machine's GPU lease, the one godot-dev's GPU runs take, so one engine at a time renders on the card. A run seen opening the GPU without `--gpu` gets a note saying to add it. Cycles bakes and renders run on the CPU and take no lease.
- **Memory.** Each run is capped at `BLENDER_DEV_MEMORY_GB` (default 8; 0 turns it off): a watchdog stops it past the cap with `MEMORY_LIMIT`, and a systemd scope with `MemoryMax` a quarter higher and no swap catches a faster climb. A run won't start with under `BLENDER_DEV_MEMORY_FLOOR_GB` (default 4) available. The default is twice the heaviest run measured on Blender 5.1.1: an empty run peaks at 0.6 GB, the selftest at 0.93 GB, a 1.3M-triangle mesh reduced to 30k and baked at 2K at 2.76 GB, and a Cycles CPU render of four 2048 px views at 4.27 GB.
- **Threads.** Each run sets `OMP_NUM_THREADS`, `OPENBLAS_NUM_THREADS` and `MKL_NUM_THREADS` to 1 unless the caller's environment sets them, so numpy in a script doesn't spread its thread pools over every core and fight Blender and the other runs sharing the machine (a least-squares refit took 90 s that way, 26 s on one thread). Set one to override it: `OMP_NUM_THREADS=8 blender-dev run …`.
- **Jobs.** `job start` runs a run or check in a detached worker, so a bake outlives the call; `job wait ID` blocks until the job settles, for up to 540 s by default (`--timeout`), which fits one call inside a 10-minute shell limit; it returns as soon as the job passes, fails, is cancelled or loses its owner, `job status` lists jobs, and `job cancel ID` stops one. State, jobs and logs live in the checkout's `.tmp/blender-dev/`; outside any git checkout, in `~/.cache/blender-dev/loose/`.

## GUI Blender

The MCP add-on (`blender-mcp`, `blender-mcp-call`) talks to a GUI Blender. `blender-dev gui [FILE]` starts one under the same controls: a detached supervisor waits for a slot however long, then runs Blender in a systemd scope whose `MemoryHigh` is `BLENDER_DEV_GUI_MEMORY_GB` (default 12) and `MemoryMax` a quarter above, and holds the slot until Blender quits. Past `MemoryHigh` the kernel slows Blender rather than killing it; only `MemoryMax` kills it, which loses unsaved work. It takes no GPU lease, since it would hold it for hours and the desktop draws on the card anyway.

The desktop's Blender launcher stays unconstrained: a kill there loses a person's work, so capping it is the user's choice.

## Develop

From the Dotfiles root, after `bun install --frozen-lockfile`:

```sh
bun run check                                   # format, lint, typecheck, tests
cd tools/blender-dev && bun run test
```

The unit tests use a fake Blender; `blender-dev selftest` is the check against a real one. `python/` holds blendkit and the check scripts, which `nix flake check` lints with ruff and types with basedpyright (`pyrightconfig.json`). The engine controls (slots, GPU lease, memory, jobs) live in `tools/dev-runtime`, shared with godot-dev.
