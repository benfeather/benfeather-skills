# blender-cli

Runs Blender headless under the machine's engine controls, so agents' Blender runs share the machine with their Godot runs. It carries blendkit, the Python library the `blender` skill builds and checks models with, and the skill's check scripts, and manages a live GUI Blender over MCP for what headless can't give. It is a package of this repo's Bun workspace; until the Dotfiles cutover, Dotfiles still builds its own copy with Nix and installs it on PATH. Blender itself comes from `dotfiles.blender`.

## Use

```sh
blender-cli run build.py -- --out model.glb    # any script; blendkit is importable
blender-cli run --gpu render.py                # a script that renders or bakes on the GPU
blender-cli run --blend scene.blend fix.py     # open a .blend first
blender-cli audit model.glb --json             # the skill's checks: audit, sheet, export-check, inspect
blender-cli selftest                           # blendkit against this machine's Blender
blender-cli job start sheet model.glb          # a long run as a job, then job wait ID
blender-cli doctor                             # Blender, the limits, who holds the slots and GPU, and the GUI session on 9876
blender-cli gui --port 9877 scene.blend        # GUI Blender, ready once its MCP add-on answers
blender-cli gui stop --port 9877               # close it: only one blender-cli started
blender-cli --help
```

`blender-cli --help` documents the commands, limits and settings; a check's own flags are `blender-cli <check> --help` (`run`'s options come before the script, the script's after `--`). This README holds only what `--help` can't say.

- **`--gpu`** is for a run that renders or bakes on the GPU. Cycles bakes and renders run on the CPU and need no `--gpu`.
- **Threads.** Each run sets `OMP_NUM_THREADS`, `OPENBLAS_NUM_THREADS` and `MKL_NUM_THREADS` to 1 unless the caller's environment sets them, so numpy in a script doesn't fight Blender and the other runs for every core. Set one to override it: `OMP_NUM_THREADS=8 blender-cli run …`.
- **Machine limits** shared with godot-cli (the engine slots, the GPU lease and the engine memory) live in engine-runtime's config, `${XDG_CONFIG_HOME:-~/.config}/engine-runtime/config.json`, as `slots`, `gpuSlots` and `memoryBudgetGB`; `ENGINE_RUNTIME_SLOTS`, `ENGINE_RUNTIME_GPU_SLOTS` and `ENGINE_RUNTIME_MEMORY_BUDGET_GB` override them. blender-cli never reads a project's `godot-cli.json`. The config, and the other shared settings (`ENGINE_RUNTIME_SLOT_WAIT`, and `ENGINE_RUNTIME_STATE_DIR` for the shared state in `${XDG_STATE_HOME:-~/.local/state}/engine-runtime/`), are described in [engine-runtime](../engine-runtime/README.md#machine-config).

## Missing binaries

`doctor` finds Blender as runs do: `BLENDER`, then `blender` on PATH, then the macOS app. On Linux it also reports `xvfb`, the path of the Xvfb that `gui` opens on. A binary it can't find carries an `install` list of commands, each enough alone, and `doctor` never runs them. A missing Blender fails `doctor` with `BLENDER_NOT_FOUND`, its message naming the commands and its details the whole report; a missing Xvfb blocks only `gui`, so `doctor` still passes.

| Binary  | macOS                         | Linux                                                           |
| ------- | ----------------------------- | --------------------------------------------------------------- |
| Blender | `brew install --cask blender` | `sudo apt install blender` or `nix profile add nixpkgs#blender` |
| Xvfb    | not used                      | `sudo apt install xvfb` or `nix profile add nixpkgs#xvfb`       |

Blender is a Homebrew cask, not a formula. apt's `blender` is 5.1 or newer only from Debian forky and Ubuntu 27.04 on (5.0 in Ubuntu 26.10, 4.3 in Debian trixie); elsewhere it installs a Blender that fails `BLENDER_TOO_OLD`, and nixpkgs' is current.

## GUI Blender

`blender-cli gui` is only for what a headless run can't give: screenshots of Blender's editors and window, and the user's open session with its unsaved state. Everything else runs headless: code through `run`, a file's scene through `inspect` and `audit`, and pictures of the model through `sheet` or `run --gpu`.

When the MCP add-on already answers on the port, `gui` reuses that session and opens nothing, FILE included, so the session's own work is never replaced. `gui stop` closes only a Blender that blender-cli started. GUI Blender runs under no memory cap, since a kill would lose unsaved work, and takes no GPU lease, since it would hold it for hours.

It opens on a private Xvfb display drawn by the GPU, because on a locked desktop whose monitors sleep the compositor offers no output and a desktop Blender never finishes starting.

`blender-mcp-call --port N` (or `BLENDER_MCP_PORT`) reaches a session on a port other than 9876.

The desktop's Blender launcher stays unconstrained: a kill there loses a person's work, so capping it is the user's choice.

## Develop

From the repo root, after `bun install --frozen-lockfile`:

```sh
bun run check                                   # format, lint, typecheck, tests, Python checks
cd packages/blender-cli && bun run test
```

The `blender-cli` on PATH is the installed build, not this checkout's. To try a change before it is installed, run the checkout's CLI: `bun packages/blender-cli/src/cli.ts doctor`.

The unit tests use a fake Blender (and, for `gui`, a fake MCP add-on); `blender-cli selftest` is the check against a real one, which CI runs. `tests/gui-live.test.ts` starts, reuses and stops a real GUI Blender on Xvfb, so it runs only on request: `BLENDER_CLI_LIVE=1 bun run test tests/gui-live.test.ts` from `packages/blender-cli`. `python/` holds blendkit and the check scripts, which `bun run check` lints with ruff and types with basedpyright. The engine controls (slots, GPU lease, memory, jobs) live in [engine-runtime](../engine-runtime/README.md), shared with godot-cli.

`bun pm pack` builds three entry points with `bun build --target bun` into `dist/`: the CLI, the job worker and the GUI supervisor, each with engine-runtime and zod bundled, so the package has no dependencies. `src/entry-point.ts` starts a worker beside the code that starts it, so the workspace runs `src/worker.ts` and the package `dist/worker.js`. `python/` ships beside `dist/`, where the bundle finds it as the source does. `bun run test:tarball` (part of `bun run check`) packs the package, installs the tarball into a scratch project outside the repo, and runs `doctor`, a job and a GUI start and stop against the fake Blender.
