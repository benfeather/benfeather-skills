# Workflow

How to run the engine from a terminal, keep a checkout healthy, and find the cause of a fault.

## The checkout

- **Import before running.** `.godot/` holds the import cache and the global class cache. Neither is committed, so a fresh checkout has neither. Run `godot-cli import` in these cases: on a fresh checkout, after a merge that brings in new `class_name` scripts or assets, and after adding an asset. A stale class cache shows up as a blank screen or a run that does nothing. It doesn't crash, and a check that imports into its own private copy passes while the checkout's game is blank.
- **Sidecars travel with their files.** Commit each `.import` and `.uid` (4.4+) file with the file it describes. Move files in the editor, or move the sidecars too. Then search for the old `res://` path, because literal paths in scripts and `.import` files don't follow a move.
- **Git LFS**: importing pointer files instead of the real assets rewrites every tracked `.import` with `valid=false` and leaves invalid UIDs; `godot-cli import` refuses while pointers remain. If it has already happened, run `git checkout -- '*.import'`, pull, then import again.
- **The diff is only your change.** Any engine run can write `res://` (a `@tool` script, a resource save in game code), so check `git status` after every import, run and test run. Engine churn has a cause; fix the cause rather than reverting by hand each time. The known causes are 3D textures imported as 2D ([assets.md](assets.md)), shader defaults pinned by an editor save ([editing.md](editing.md)), stray `metadata/` lines, and `override.cfg`.

## Running the engine

- **Headless runs draw nothing.** `--headless` disables rendering and uses dummy audio. It tests logic and physics, never pixels. A picture needs a display and a renderer (`godot-cli scene shot`).
- **Run scripts through `godot-cli engine run`**, not bare Godot: Godot often exits 0 after script errors ([export.md](export.md) has the export case) and compiles a `-s` script before its autoloads register. `--check-only` parses only the script named, where `godot-cli check types` compiles them all.
- **Flags**: `--quit-after N` counts main-loop iterations, not seconds or physics ticks. `--fixed-fps N` steps time by fixed amounts for repeatable runs, but not across networked copies. `--debug-collisions`, `--debug-navigation`, `--debug-paths` and `--debug-avoidance` draw those shapes in a drawn run, which suits shots of physics and navigation work. Godot ignores an unknown option without a word, so check `godot-cli engine run -- --help`.
- **Draw on `godot-cli`'s private display** (`engine run --render software|gpu`, `scene shot`, `movie`): an Xvfb display it starts and tears down for the run, off the desktop. macOS has neither it nor software drawing: `--render gpu` draws there with no window, in Godot's embedded mode. The scene commands present a small window whatever the `--resolution`; `engine run` presents it whole, so a script that captures or times large pictures draws them offscreen ([performance.md](performance.md#drawing-offscreen)). For a real Wayland window, add `--display wayland` (it needs `sway`; `godot-cli doctor` gives the command that installs it): a headless compositor with its own runtime folder and Godot on its Wayland driver, removed safely after. Never build a session by hand: a session bus started in a temporary `XDG_RUNTIME_DIR` runs the document portal, which mounts the user's shared files, writable, at `$dir/doc`, and a plain `rm -rf` of the folder follows that mount and deletes them.
- **Software Vulkan** (lavapipe, llvmpipe) draws a small scene for a shot but can't run a large level. Measure timing on the GPU.
- **Fast runs**: [testing.md](testing.md)'s scenario pacing.

## Checkouts and editors

- **One session per checkout.** A second agent works in its own git worktree, with its own editor if it changes scenes ([editing.md](editing.md)).
- **New scripts**: run `godot-cli import` after adding one, so it gets its `.uid`.
- **Leave scripts alone while the game runs from them.** A hot reload can load a half-written file and carry on.

## Debugging

Find the cause before changing code:

1. **Reproduce** with the narrowest run: one scene, one debug command, one seed.
2. **Bisect** to the commit that introduced it (`git bisect run` with a `godot-cli engine run` check).
3. **Rule out one suspect at a time** with a probe: swap the data, the material, the node or the scene for a known-good one, or print the value you suspect. In pests-included, three diagnoses blamed the renderer first and were wrong every time. Check the camera's framing before suspecting the renderer.
4. **Read the engine source** for the version in use when the behaviour contradicts the docs: `github.com/godotengine/godot`, at the release tag.
5. **Fix the cause** with a test or a check that failed before the fix.

An engine or add-on bug gets a minimal reproduction and an entry in the project's notes, and goes upstream by the `upstream-bug` skill.
