# blender-dev

Runs Blender headless under the machine's engine controls, so agents' Blender runs share the machine with their Godot runs. It carries blendkit, the Python library the `blender` skill builds and checks models with, and the skill's check scripts, and manages a live GUI Blender over MCP for what headless can't give ([GUI Blender](#gui-blender)). It is a member of the Dotfiles TypeScript toolset (`tools/`), built by Nix and installed on PATH by Home Manager; Blender itself comes from `dotfiles.blender`.

## Use

```sh
blender-dev run build.py -- --out model.glb    # any script; blendkit is importable
blender-dev run --gpu render.py                # a script that renders or bakes on the GPU
blender-dev run --blend scene.blend fix.py     # open a .blend first
blender-dev audit model.glb --json             # the skill's checks: audit, sheet, export-check, inspect
blender-dev selftest                           # blendkit against this machine's Blender
blender-dev job start sheet model.glb          # a long run as a job, then job wait ID
blender-dev doctor                             # Blender, the limits, who holds the slots and GPU, and the GUI session on 9876
blender-dev gui --port 9877 scene.blend        # GUI Blender, ready once its MCP add-on answers
blender-dev gui stop --port 9877               # close it: only one blender-dev started
blender-dev --help
```

`--json` prints one result, `{version, ok, operation, jobId, data, error}`, as godot-dev does. A check's arguments all go to its script (`blender-dev sheet --help`); `run`'s own options come before the script and the script's after `--`. The text form prints Blender's output, then a line with the exit, time, peak memory, GPU and log.

`blender-dev inspect scene.blend` lists each animated object's active action and frame range, then its NLA tracks in order. It shows track mute and solo state, plus each strip's action, blend type, frame range, mute state, and influence when animated or different from 1. Use `blender-dev inspect scene.blend --json report.json` to write the same details under each animated object's `animation` key.

## Runtime

- **Admission.** A run, and GUI Blender, is admitted in one call to dev-runtime's `admit`, which takes in order the GPU lease (for a run that draws), the memory floor's wait, a slot of the repository's engine pool and a memory claim; Blender then holds them until it ends, and a process it starts (`DEV_RUNTIME_ADMISSION` names the admission) takes only what that lacks.
- **Slots.** Every run takes a slot of the repository's engine pool, the one godot-dev's runs take (`~/.cache/godot-dev/slots/<repo>-<hash>/`, keyed by the main checkout, so worktrees share it). Its size is `engine.slots` in the repository's `godot-dev.json`, else half the cores; `GODOT_DEV_SLOTS` overrides it. A run that waits names who holds the slots (pid, operation, job, checkout, start time) as it starts waiting, each minute and when they change. In the foreground it waits 90 s, then fails `RESOURCE_BUSY` naming them; `GODOT_DEV_SLOT_WAIT=<seconds>` waits longer, and a `job start` job waits its turn however long, logging what it waits behind in its `slot-wait` log. The GPU lease waits the same way, with a wait of its own: a GPU run may wait that long for the GPU lease and then that long again for its engine slot, and the memory floor and claim each wait the same way.
- **GPU.** A run that draws on the GPU (`run --gpu`, `sheet`, `selftest`) first takes the machine's GPU lease, the one godot-dev's GPU runs take: one of its slots, so it shares the card with other runs that make pictures, as many as the card's memory holds beside the desktop, or one while a game is open (`GODOT_DEV_GPU_SLOTS` overrides it; `doctor` names the size), and waits while a timed godot-dev run has it. Inside a command admitted without the GPU (godot-dev's `render run` in software, `network run` without `--mode gpu`, or a `blender-dev run` without `--gpu`), a GPU run fails `GPU_NOT_INHERITED` at once rather than wait for the GPU holding that command's slots and memory, which the GPU's holder may be waiting on: start that command with `--mode gpu` (or `--gpu`), so it takes the GPU first and hands it down. A run seen opening the GPU without `--gpu` gets a note saying to add it. Cycles bakes and renders run on the CPU and take no lease.
- **Memory.** Each run is capped at `BLENDER_DEV_MEMORY_GB` (default 8; 0 turns the cap off, and the run still claims 8): a watchdog stops it past the cap with `MEMORY_LIMIT`, and a systemd scope with `MemoryMax` a quarter higher (at most RAM less 4 GB) and no swap catches a faster climb. Once it holds its slot, a run claims what it is expected to hold of the machine's engine memory, the pool every Godot and Blender process claims from (RAM less 4 GB, or `GODOT_DEV_MEMORY_BUDGET_GB`), waiting its turn and naming the holders when the claims would not fit: the most of the last five successful runs with its operation, script and `.blend` held (kept in the checkout's state, `run-peaks.json`), ×1.25 rounded up to 0.5 GB, else its whole cap, never over the cap. A run past its claim while the machine has under the memory floor available is stopped `LOW_MEMORY`, retryable; GUI Blender claims `BLENDER_DEV_GUI_MEMORY_GB`. Before its slot, a run waits, as long as it would for a slot (5 minutes in a job), for `BLENDER_DEV_MEMORY_FLOOR_GB` (default 4) to be available, then fails `LOW_MEMORY`. The default is twice the heaviest run measured on Blender 5.1.1: an empty run peaks at 0.6 GB, the selftest at 0.93 GB, a 1.3M-triangle mesh reduced to 30k and baked at 2K at 2.76 GB, and a Cycles CPU render of four 2048 px views at 4.27 GB.
- **Threads.** Each run sets `OMP_NUM_THREADS`, `OPENBLAS_NUM_THREADS` and `MKL_NUM_THREADS` to 1 unless the caller's environment sets them, so numpy in a script doesn't spread its thread pools over every core and fight Blender and the other runs sharing the machine (a least-squares refit took 90 s that way, 26 s on one thread). Set one to override it: `OMP_NUM_THREADS=8 blender-dev run …`.
- **Jobs.** `job start` runs a run or check in a detached worker, so a bake outlives the call; `job wait ID` blocks until the job settles, for up to 540 s by default (`--timeout`), which fits one call inside a 10-minute shell limit; it returns as soon as the job passes, fails, is cancelled or loses its owner, `job status` lists jobs, and `job cancel ID` stops one. State, jobs and logs live in the checkout's `.tmp/blender-dev/`; outside any git checkout, in `~/.cache/blender-dev/loose/`.

## GUI Blender

The MCP add-on (`blender-mcp`, `blender-mcp-call`) talks to a GUI Blender on a port (9876 by default). `blender-dev gui [--port N] [FILE]` gives an agent one that answers there, for the two things a headless run can't give: screenshots of Blender's editors and window (`get_screenshot_of_area_as_image`, `get_screenshot_of_window_as_image`, and the `jump_to_*` tools that frame them), and the user's open session with its unsaved state. Everything else runs headless: code through `run`, a file's scene through `inspect` and `audit`, and pictures of the model through `sheet` or `run --gpu`.

- **Reuse.** When the add-on already answers on the port, `gui` reports that session as it is (`reused: true`; `owned` says whether blender-dev started it) and opens nothing: FILE is not opened over the session's own work, and a note says so.
- **Start.** Otherwise a supervisor is admitted as a run is, without the GPU: the memory floor's wait, a slot of the repository's pool and a claim of `BLENDER_DEV_GUI_MEMORY_GB` (default 12, over 0) of the engine memory, which pass to Blender, which holds them until it quits. Blender runs under no memory cap, since a kill would lose unsaved work. It takes no GPU lease, since it would hold it for hours. A refusal or a bad setting before Blender starts comes back from `gui` as its error. The supervisor runs in a session and a systemd scope of its own, so Blender outlives the call that started it, and a sandbox that kills that call's process group or cgroup.
- **Display.** Blender opens on a private Xvfb display of its own (`gui-display.ts`), drawing with its Vulkan backend on the GPU (Xvfb's own GL is software), so nothing reaches the desktop and the desktop's state can't stop it. On a locked desktop whose monitors sleep, the compositor offers no output: GUI Blender on Wayland stalls before its window, and on X11 fails to make a 0×0 one, so it never runs its startup script. Off Linux, Blender opens on the login session's own display. Xvfb quits with Blender.
- **Readiness.** Blender runs `python/gui_start.py`, which starts the add-on's server on the port (not the one in the add-on's preferences) and answers in a status file. `gui` returns `state: ready` with Blender's pid once the add-on answers on the port as that Blender, and otherwise fails, closing what it started: `BLENDER_NOT_FOUND`, `DISPLAY_UNAVAILABLE` (Xvfb missing or naming no display), `ADDON_MISSING`, `ADDON_OFFLINE` (Blender's online access is off), `ADDON_NOT_LISTENING` or `ADDON_NOT_CONNECTING`, `GUI_EXITED` with the end of the log (Blender's at `--log-level info`, which names its window system and GPU, and the supervisor's own errors), `PORT_BUSY` (something else holds the port) and `GUI_TIMEOUT` after `--timeout` (default 120 s, admission's waits included).
- **Ownership.** What `gui` starts is recorded per port in `~/.cache/blender-dev/gui/` (pid and start time, the supervisor's, the checkout, the log). `gui stop [--port N]` closes only a Blender recorded there, never a session someone else opened. `doctor [--port N]` says whether a session answers on the port, whose it is, and which ones blender-dev runs.

`blender-mcp-call --port N` (or `BLENDER_MCP_PORT`) reaches a session on another port.

The desktop's Blender launcher stays unconstrained: a kill there loses a person's work, so capping it is the user's choice.

## Develop

From the Dotfiles root, after `bun install --frozen-lockfile`:

```sh
bun run check                                   # format, lint, typecheck, tests
cd tools/blender-dev && bun run test
```

The `blender-dev` on PATH is the installed build, not this checkout's. To try a change before it is installed, run the checkout's CLI: `bun tools/blender-dev/src/cli.ts doctor`.

The unit tests use a fake Blender (and, for `gui`, a fake MCP add-on); `blender-dev selftest` is the check against a real one. `tests/gui-live.test.ts` starts, reuses and stops a real GUI Blender; it opens a window on Xvfb, so it runs only on request: `BLENDER_DEV_LIVE=1 bun run test tests/gui-live.test.ts` from `tools/blender-dev`. `python/` holds blendkit and the check scripts, which `nix flake check` lints with ruff and types with basedpyright (`pyrightconfig.json`). The engine controls (slots, GPU lease, memory, jobs) live in `tools/dev-runtime`, shared with godot-dev.
