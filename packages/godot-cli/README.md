# godot-cli

Runs any Godot 4 project's workflows: setup, checks, GUT tests, scenarios, scene captures, the editor and its MCP bridge. It runs under the machine's engine controls, [engine-runtime](../engine-runtime/README.md), which it shares with blender-cli.

## Use

Run it from anywhere inside a Godot project: it finds the project from the current directory (the nearest `project.godot`, else the Git root), or from `--project PATH`.

A project adds it as a dev dependency (`bun add -d @benfeather/godot-cli`) and runs it as `bunx --no-install godot-cli <command>`, or through a `package.json` script such as `"godot": "godot-cli"` (`bun run godot doctor`). Never run plain `bunx godot-cli`: npm's `godot-cli` is an unrelated package, and in a clone or worktree that hasn't run `bun install` yet, bunx downloads and runs it. The git hooks that `setup` installs run the committing worktree's `node_modules/.bin/godot-cli`, else the `godot-cli` on PATH. The examples below write the command as `godot-cli`.

```sh
godot-cli doctor          # the engine, tools, import cache, editor and machine pools
godot-cli setup           # Bun packages, LFS, hooks, the editor extension, then a headless import
godot-cli verify          # the gate
godot-cli check scripts player.gd
godot-cli check scripts --since master                          # the scripts the change since master reaches
godot-cli test player_movement --test test_jump                 # the test functions named like test_jump
godot-cli job start "scenario run" -- --since master            # play what scenario affected names
godot-cli scene shot levels/arena.tscn --camera Camera --sheet
godot-cli scene clips player/rig.glb --clip walk --bone Hips   # a clip's tracks and root travel
godot-cli scene placement-audit audit.json --seed 3            # props that float or clip into each other
godot-cli scene bench bench.json --out .tmp/bench/before        # frame times along camera segments
godot-cli image stats shot.png --region lamp=400,300,500,360    # a region's colour, by numbers
godot-cli help            # every command, and what holds for every call
godot-cli selftest        # godot-cli's own commands against this machine's Godot
```

`godot-cli <command> --help`, in any folder, is each command's documentation: its flags, outputs, error codes, waits and limits. This README holds only what `--help` can't say.

- **Long work** goes through `godot-cli job start "<operation>" -- <its command line>`, then `godot-cli job wait ID` in the foreground until the job is terminal; read the job's state for its verdict. The job runs in a detached worker: ending the command that started it, or the agent pausing at a usage limit, doesn't cancel it, so resume with the same job ID.
- **Logs** stay under `.tmp/godot-cli/jobs/<id>/logs/`. `.tmp/` holds a `.gitignore` of `*`, so `rg` searches them only with `-uu`.
- **GLBs** aren't godot-cli's to read or edit ([#359](https://github.com/benfeather/dotfiles/issues/359)): `blender-cli inspect` reads one, and the godot skill's `scripts/glb_json.py` rewrites its glTF JSON.
- **MCP**: agents run godot-cli through this CLI; it serves no MCP tools of its own ([#360](https://github.com/benfeather/dotfiles/issues/360)). Its one MCP server is the editor bridge, `mcp serve godot`, which `mcp call` drives.
- **A project in a subfolder** of its repository is out of scope: run plain `godot` there.
- **macOS** keeps engine runs off the network with `sandbox-exec`, but has no private network or display to give them. Runs share the machine's loopback ports, so two that bind one port collide. `--render gpu` draws with no window, in Godot's embedded mode (`--embedded`, with the debugger it needs), so a run never takes the focus: its `DisplayServer` is named `embedded`, a window can't be resized (from Godot 4.8 a game that sets its own size keeps the run's `--resolution`), frames come no faster than about 120 a second, even with vsync off, and `EngineDebugger.is_active()` is true. godot-cli gives those arguments to each Godot it starts, but not to a `godot` that a `render run` command starts itself: run it as `godot-cli engine run` there, or it opens a window. `--render software` and `--display wayland` are unavailable. A worktree's editor is headless, and `editor start --headless` keeps the main checkout's off the desktop too: the bridge edits scenes, but `editor_screenshot` fails. `editor start --render gpu` opens a worktree's in the embedded mode instead, where it works.
- **Drawn runs** (`engine run --render software|gpu`, `scene shot`, `scene movie`) draw on a private display started for the run: an Xvfb, or with `--display wayland` a headless sway in a runtime folder of its own, where no session bus starts, with Godot on its Wayland driver. The folder is removed by unmounting what is under it, then `rm -rf --one-file-system`, so a hand-made session's cleanup can't delete the user's files through the document portal's mount ([#435](https://github.com/benfeather/dotfiles/issues/435)). Godot 4.7 can hang at quit on an idle headless compositor, so the sway flips its output's subpixel layout twice a second to keep Godot's Wayland event thread waking.
- **A private Xvfb's number** is claimed by X's own lock file, `/tmp/.X<number>-lock`, from 100 up ([#214](https://github.com/benfeather/benfeather-skills/issues/214)). `Xvfb -displayfd` would pick a number itself, but it takes no lock and sees only its own network namespace, so a drawn scenario's Xvfb, which starts in the scenario's private network, would replace the socket of another run's display. A run that is killed outright leaves its lock behind, and later runs pass over that number. A drawn run whose Godot can't reach its display, or loses it while it runs, fails `DISPLAY_LOST`.
- **An editor on the GPU** (`editor start --render gpu`, a worktree's only) holds a slot of the GPU lease until it closes, often for hours, so the lease treats it apart ([#170](https://github.com/benfeather/benfeather-skills/issues/170)). A run that could start only once it closes (a `--timed` one, or any drawn one on a lease of one) fails `RESOURCE_BUSY` at once, naming the editor, rather than queue and hold up every drawn run behind it. Editors leave one slot to runs where the lease has more than one. godot-cli never closes an editor to make room, which would lose unsaved work: whoever opened it runs `editor stop`.
- **Presenting a window** to a virtual display costs CPU time that grows with the window, and at full size it can cost more than the frame ([#159](https://github.com/benfeather/benfeather-skills/issues/159)). So every command that owns its drawing presents at most 320x180 (`gd/small_window.gd`): `scene views` and `scene walk` draw into a `SubViewport`, and `scene shot`, `scene movie` and a drawn `scene trace` shrink the display's window under a root `Window` that keeps the size asked for, so the scene and its pictures don't change. `scene bench` presents nothing at all: it takes the root viewport off the window, which also lifts macOS's 120 frames a second. `engine run` leaves the window at `--resolution`, as its size is part of what the script sees; the godot skill's `performance.md` shows how such a script draws offscreen. The GPU time `scene views --gpu-time` reports is the drawing alone, presenting not included.
- **A movie's size** is `--resolution`'s, else the project's own. Godot's movie writer reads it from the project settings, never the window, and crops the root viewport's picture to it. So `gd/movie.gd` lends the settings the size of that picture as the writer starts, and ffmpeg adds the black bars a stretch aspect such as `keep` leaves in a window of another shape ([#192](https://github.com/benfeather/benfeather-skills/issues/192)).

## Install hints

`doctor` finds Godot as runs do: `GODOT`, then the profile's `engine.executable`, on PATH. A binary it can't find carries an `install` list of commands, each enough alone, and `doctor` never runs them. A missing Godot fails `doctor` with `GODOT_NOT_FOUND`, its message naming the commands and its details the whole report. The others block only the commands that run them, so `doctor` still passes. gdformat and gdlint carry the list only when found on PATH: a dev shell that lacks them needs building, not an install.

| Binary           | macOS                       | Linux                                                                    |
| ---------------- | --------------------------- | ------------------------------------------------------------------------ |
| Godot            | `brew install --cask godot` | `sudo apt install godot` or `nix profile add nixpkgs#godot_4_7`          |
| ffmpeg           | `brew install ffmpeg`       | `sudo apt install ffmpeg` or `nix profile add nixpkgs#ffmpeg`            |
| ImageMagick      | `brew install imagemagick`  | `sudo apt install imagemagick` or `nix profile add nixpkgs#imagemagick`  |
| gdformat, gdlint | `brew install gdtoolkit`    | `pipx install "gdtoolkit==4.*"` or `nix profile add nixpkgs#gdtoolkit_4` |
| Xvfb             | not used                    | `sudo apt install xvfb` or `nix profile add nixpkgs#xvfb`                |
| sway             | not used                    | `sudo apt install sway` or `nix profile add nixpkgs#sway-unwrapped`      |

The nix names are the ones the repository's dev shell uses. Godot is a Homebrew cask. apt's `godot` is 4.5 or newer only from Debian forky and Ubuntu 26.10 on (3.6 in Debian trixie); elsewhere it installs a Godot that doctor reports below `engine.minimumVersion`. No Debian or Ubuntu package ships gdtoolkit, so Linux installs it with pipx. Debian trixie's and Ubuntu 25.04's `imagemagick` and later are ImageMagick 7, which has `magick`.

## The editor

An open editor owns its checkout's `.tscn` and `.tres` files, so change them through it: `editor start`, then `mcp call` (`mcp catalog TOOL` lists a tool's arguments), then `editor stop`. Saving one scene can rewrite resources the change never touched; `mcp call` lists them as its spill, so check each with `git diff` and restore those the change doesn't need.

Projects add `/addons/godot_cli_mcp` to `.gitignore` rather than commit godot-cli's editor extension: `setup` writes it in each checkout. Leave off the trailing slash, so the line also ignores a symlink in the folder's place.

## Landing

`godot-cli merge check <branch> --into <base>` is the Godot half of a landing. The rest (push, PR, merge, clean-up) is the `orchestrator` skill's `scripts/land.sh`, which runs `merge check` as its `--check`.

A commit hook in a godot-cli project checks what is staged and never changes it: `merge` commits through the hooks, so whatever a hook stages lands in the merge commit unchecked ([#210](https://github.com/benfeather/dotfiles/issues/210)).

## Project profile

A `godot-cli.json` beside `project.godot` is optional; `godot-cli init` writes one with the defaults, and [project.schema.json](project.schema.json) describes every field. Scenarios, the naming policy and the editor ownership rules are opt-in fields.

An operation fails when Godot logs an engine error. When one isn't the project's to fix, as when an add-on logs it whenever it registers, name its exact line and the reason under `engine.knownErrors`:

```json
{
  "engine": {
    "knownErrors": [
      {
        "line": "ERROR: Object 'Player' already has member 'play'.",
        "reason": "logged as the add-on registers on Godot 4.8 (its issue #26)"
      }
    ]
  }
}
```

Every operation passes over those lines alone; `import` lists the ones it logs as warnings.

## Scenarios side by side

`scenario run` plays its scenarios at once, as many as the machine's free engine slots, engine memory and GPU lease hold, so several take about as long as the longest one ([#216](https://github.com/benfeather/benfeather-skills/issues/216)). The result, its order and each play's logs are the ones they give in turn.

- **Slots**: the first scenario waits for its turn, and the others join it on what is free at that moment, tried again as each play ends and every second. So no scenario waits behind another of its own run, and with one slot free they play in turn.
- **Wall time**: each budget and timeout counts from the scenario's own start. A play that one of them stopped, or a software stall or a slow host did, while others played is played again alone, and that one counts; its `note` says so. A failed check is a verdict, and isn't played again.
- **In turn, always**: a scenario that times frames (`timed`), a run given `--port`, a run inside another run's engine slots, `--repeat`'s plays of one scenario, and a project git doesn't track.
- **Errors**: a scenario that fails keeps the others playing. One that can't be played at all stops them, as a cancel does.
- **`user://`**: each play has a folder of its own, empty at its start, in its folder of the job (`scenarios/<name>_<n>/`), which its copies share. It never reads or writes the player's saves. The shaders its drawn plays compile are kept for the checkout's next ones.

## Settings

The machine's limits (the engine slot pool's size, the GPU lease, the engine memory budget) are engine-runtime's [machine config](../engine-runtime/README.md#machine-config), shared with blender-cli, and its other settings are listed under [Settings](../engine-runtime/README.md#settings); `godot-cli.json` holds only what is the project's own. Each command's `--help` names the settings it reads.

godot-cli runs gdtoolkit, ffmpeg, ImageMagick, fontconfig, Git, Node (for the MCP bridge) and, on Linux, Xvfb and sway from PATH, so a project's dev shell gives them.

## Extensions

The profile's `extensions` lists modules that add operations and gate steps: `godot-cli/merge` (bundled; adds `merge check`), or a path to one of the project's own TypeScript modules. A project's own checks (its asset credits, a lint of its conventions, its TypeScript tools) go in its extension as `defineVerifyStep` steps, not in godot-cli.

```ts
import { define, z } from 'godot-cli'

define({
  name: 'hive census',
  description: 'Count the hives in a level.',
  schema: z.object({ level: z.string() }).strict(),
  handler: (ctx, input) => ({ level: input.level }),
})
```

What an extension may import, and each export's contract, is [src/extension.ts](src/extension.ts) and the doc comments it re-exports: `define`, `defineVerifyStep`, `selectByChange` to select by `--changed`/`--since`, `requireVerdict` and `verdictData` to report a run's cases, and `outputPath` for a file written where the caller asks. On first load godot-cli writes `node_modules/godot-cli`, a package re-exporting the running tool's own extension entry, so the extension reaches the tool that loaded it, whether the workspace's source or the installed bundle. Installed from npm, the bundle has no type declarations yet, so an extension type-checks only against the workspace's source.

## Develop

From the repo root, after `bun install --frozen-lockfile`:

```sh
bun run check                                   # format, lint, typecheck, GDScript checks, tests
cd packages/godot-cli && bun run test:fast tests/scene/scene.test.ts
```

`bun run check` runs gdformat and gdlint on `gd/` (against [gdlintrc](gdlintrc)); without gdtoolkit on PATH it fails naming the missing tool, and `nix shell nixpkgs#gdtoolkit_4 --command bun run check` gives it. The tests of what macOS lacks (`/proc`, pid and mount namespaces, systemd scopes, sway) skip there, as each test does without the program it needs, each noting what it needs and the CI job that runs them; `bun run test:fast --reporter=verbose` shows the notes.

`bun pm pack` bundles each entry point [src/entry-point.ts](src/entry-point.ts) lists (the CLI, the extension entry, the bundled extensions and each worker) with [build.ts](build.ts) into `dist/`, at the paths they have under `src/`, with engine-runtime and the other pure-JS dependencies bundled. The bundle splits the code its entries share into chunks, so a project's extension loaded by path reaches the CLI's own registry. A worker entry is never imported by other code, so its main block stays in its own bundle. `gd/` (but its tests) and `project.schema.json` ship beside `dist/`, where the bundle finds them as the source does; a project points its `$schema` at `node_modules/@benfeather/godot-cli/project.schema.json`. `bun run test:tarball` (part of `bun run check`) packs the package, installs the tarball into a scratch project outside the repo, and runs `doctor`, the editor extension's install, a project extension and a bundled one, a job, and each worker's entry.

The unit tests use a fake engine; `godot-cli selftest` is the check against a real Godot (`--gut DIR` adds the GUT checks), which CI runs. Operations register in `src/registry.ts`; `gd/` holds the GDScript runners the engine loads as `res://godot_cli_tools/`.
