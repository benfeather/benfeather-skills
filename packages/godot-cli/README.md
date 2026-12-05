# godot-dev

Runs any Godot 4 project's workflows: setup, checks, GUT tests, scenarios, scene captures, the editor and its MCP bridge. It is a member of the Dotfiles TypeScript toolset (`tools/`), built by Nix and installed on PATH by Home Manager.

## Use

Run it from anywhere inside a Godot project: it finds the project from the current directory (the nearest `project.godot`, else the Git root), or from `--project PATH`.

```sh
godot-dev doctor          # the engine, tools, import cache, editor and machine pools
godot-dev setup           # Bun packages, LFS, hooks, the editor extension, then a headless import
godot-dev verify          # the gate
godot-dev check scripts player.gd
godot-dev check scripts --since master                          # the scripts the change since master reaches
godot-dev test player_movement --test test_jump                 # the test functions named like test_jump
godot-dev job start "scenario run" -- --since master            # play what scenario affected names
godot-dev scene shot levels/arena.tscn --camera Camera --sheet
godot-dev scene clips player/rig.glb --clip walk --bone Hips   # a clip's tracks and root travel
godot-dev image stats shot.png --region lamp=400,300,500,360    # a region's colour, by numbers
godot-dev help            # every command; `<command> --help` is its documentation
godot-dev selftest        # godot-dev's own commands against this machine's Godot
```

`--json` prints one result, `{version, ok, operation, jobId, data, error}`. A job's text names it on a pass as on a failure (`job: <id>`, with `log: <path>` when the operation keeps one), `--quiet` too, so a run's prints are read from `.tmp/godot-dev/jobs/<id>/logs/` without guessing. Arguments for Godot or the game follow `--`: `engine run` reads Godot's own command line there as Godot does, and `scenario run` passes the game its words unread. For long work, use `godot-dev job start "<operation>" -- <its command line>`, its one form, and keep waiting in the foreground with `godot-dev job wait ID` until the job reaches a terminal state. Read the returned job state for its verdict.

GLBs aren't godot-dev's to read or edit ([#359](https://github.com/benfeather/dotfiles/issues/359)): `blender-dev inspect` reads one, and the godot skill's `scripts/glb_json.py` rewrites its glTF JSON.

Agents run godot-dev through this CLI: it serves no MCP tools of its own ([#360](https://github.com/benfeather/dotfiles/issues/360)). Its one MCP server is the editor bridge, `mcp serve godot`, which `mcp call` drives (see [The editor](#the-editor)).

### Dropped commands

These commands were dropped as redundant ([#362](https://github.com/benfeather/dotfiles/issues/362)). Use these instead:

- `assets run`: `python3 -I x.py`, `blender-dev run x.py`, or `godot-dev engine run -- --headless -s x.gd`.
- `process start|stop|list` and `wait`: the harness's tracked background run, or `job start`.
- `image compare-builds`: `worktree add <sha>`, the same capture in both trees, then `image sheet`.
- `test stress`: a few `job start test …` runs.
- `sweep`, the deprecated alias: `seed sweep`.
- `files`: `git ls-files -co --exclude-standard`.
- `workspace ignore`: `setup`, which writes the `.gdignore` files.
- `config schema`: the shipped [project.schema.json](project.schema.json).
- `clean`: `git clean -ndX` once no editor or job is running.
- `catalog`: `godot-dev help`, and `<command> --help` or `--schema` for one command.

### Outputs

An output is a file or folder an operation writes where its caller asks: `image sheet --out`, `image crop --out`, `image diff --heatmap`, `scene shot`, `scene movie`, `scene trace`, `scenario run --out` and `--video`, and `merge check`'s evidence copy. One module, `src/output/`, resolves each, and the same rules hold for all of them:

- An output beside a list of inputs is a flag, never a positional word, so a shell glob names only inputs: `image sheet --out .tmp/sheet.png .tmp/shots/*.png`. Given no `--out`, `image sheet` writes `sheet.png` in its job's folder and names the path; it refuses an `--out` that is one of its images (`OUTPUT_IS_IMAGE`).
- A file output asked as a folder (ending in `/`, an existing folder, or a path with no extension) writes its default name inside it (`sheet.png`, `crop.png`, `heatmap.png`, `trace.csv`, `<scenario>.mp4`). The result and its text name the final path.
- It may lie anywhere in this checkout or, from a worktree, under the `.tmp/` of the main checkout or of a checkout holding this one.
- An existing output under a `.tmp/` folder is replaced. Anywhere else it is refused with `OUTPUT_EXISTS` unless the call passes `--overwrite`; for an output folder, "existing" means it already holds files.

`mcp call`, `import` and `setup` also report their **spill**: the files they changed beyond what they were asked to write, from the checkout's change set before and after. The text ends with `also changed: N files` and each path; `--json` holds them as `alsoChanged`. A failure's details carry it too. With nothing spilled there is no line. Paths are from the project's root, a project in a subfolder of its repository included; a project in no Git repository tells none.

Each wait defaults to 540 seconds, leaving time to print the result within a 10-minute shell call. Set the shell tool’s timeout to 600 seconds or pass a shorter `--timeout SECONDS` to fit the shell tool’s limit. If the wait expires while the job is queued or running, it exits with status 1 and `JOB_WAIT_TIMEOUT`, the job’s current state and the command to resume waiting on the same ID.

`scene clips --bone 'LeftFoot,RightFoot,*Toe*'` accepts comma-separated, case-insensitive globs (optional braces). Listed rotation tracks report `swingDegrees`, the maximum shortest-arc angle from the first stored key to any stored key. Opposite quaternion signs represent the same rotation.

`godot-dev scene clips walk.tres --body body.glb` reports `footHeight` for each clip. The probe starts from the body's bone rests and samples enabled position, rotation and scale tracks at 31 evenly spaced times, including both clip endpoints. It maps track subnames to exact bone names on the body's single skeleton. It selects vertices whose strongest positive skin weight belongs to a bone matching `--foot-bone` (default `*foot*,*toe*`) and applies all skin influences to each selected vertex. Matching descendants, such as a toe, contribute to their highest matching ancestor. Each entry in `footHeight.feet` gives the minimum and maximum of that foot’s lowest selected vertex at each sample (`minY`, `maxY`), in scene Y in Godot units. `minAt` is the time in seconds of the sampled minimum. The body root and mesh transforms contribute to scene Y. Sampling uses the base mesh and raw bone poses, without evaluating node animation, blend shapes, IK, or game logic. The probe reports a reason when the body lacks a single supported skeleton, suitable skinned vertices or valid binds, or the clip lacks compatible, unambiguous bone transform tracks.

## Landing

`godot-dev merge check <branch> --into <base>` checks a finished branch for landing, from any checkout. In the branch's worktree it merges the base in through the commit hooks, then runs the gate, the GUT tests and the scenarios the diff reaches on the merged commit, each on that commit's files alone. It keeps the evidence given and its passed jobs in the main checkout's `.tmp/evidence/<as>/`, and prints the verdict and the checked commit (`checked`). It pushes nothing, opens no PR and removes nothing. `--help` names its flags and refusals.

The rest of a landing is the `orchestrator` skill's `scripts/land.sh`, which runs `merge check` as its `--check` ([#346](https://github.com/benfeather/dotfiles/issues/346)). It replaces what `merge` used to do:

- **The push and the PR**: `land.sh` pushes the branch and opens the PR from `--title` and `--body-file`, written with the `pr` skill. The PR-field flags (`--summary`, `--before`, `--after`, `--playtest`, `--door`, `--blast-radius`) and template filling are gone.
- **Sign-off**: open the PR and label it with `gh` by hand. The `awaiting-human` state is gone.
- **The merge, issue closing and clean-up**: `land.sh` pushes the checked commit to the base (refusing UNCHECKED_HEAD, REMOTE_AHEAD, TARGET_MOVED and PR_CLOSED), fast-forwards the base's checkout, closes the `--closes` issues GitHub leaves open, and removes the worktree and branch. The scratch move is gone: pass what should outlive the worktree to `merge check` as evidence.
- **The editor handoff**: pass `--before-cleanup 'godot-dev editor stop'` to close the worktree's editor before removal, and `--after-land 'godot-dev editor refresh --since "$LAND_FROM"'` to refresh the base's editor, or import with none open. The orchestrator skill shows the whole call.

## The editor

An open editor owns its checkout's `.tscn` and `.tres` files, so change them through it. In a worktree, `editor start` opens the worktree's own editor on a private display, `mcp call` drives it, and `editor stop` closes it. `mcp catalog TOOL` lists a tool's arguments. A resource's exported properties are set and saved with `resource_write`, which loads the `.tres` through the editor, sets the properties and saves it with `ResourceSaver`, so its UID and the editor's cache stay right; `execute_code` reaches only a running game.

```sh
godot-dev editor start
echo '{"calls":[{"name":"resource_write","arguments":{"file_path":"res://tuning.tres","properties":{"speed":4.0}}}]}' > calls.json
godot-dev mcp call --input calls.json
godot-dev editor stop
```

Each `--calls` takes one call or a JSON array of them inline, as in `--calls '{"name":"editor_refresh"}'`. Before it starts the bridge, `mcp call` checks each call against the pinned server's catalogue, and an unknown tool, an argument key the tool doesn't take or a missing required one fails with `INVALID_ARGUMENT` naming the keys the tool takes.

`mcp call` answers `{ results }`, with its spill (see [Outputs](#outputs)). Saving one scene, Godot's editor also saves each resource it holds as edited, and a newer editor writes them in its own format (4.6+ adds `unique_id`s), so a save can rewrite files the change never touched. A call's own targets are each `res://` path its arguments name, with its `.uid` or `.import` sidecar and any file under a named folder; check each other file with `git diff` and restore those the change doesn't need.

`mcp call` routes two calls through godot-dev's toolkit extension in `addons/godot_dev_mcp/` (either folder may be a symlink): a `resource_write`, and a `node_set_property` of null. `setup` installs the extension in a project that has the toolkit add-on (`addons/godot_mcp_toolkit/`) and reports it under `extension`, whose `health.next` says to gitignore the folder while git doesn't; `doctor` reports it under `mcpExtension`, with the fix when it is missing, older or edited, or tracked or not ignored. Projects add `/addons/godot_dev_mcp` to `.gitignore` rather than commit it: setup writes it in each checkout, and an untracked copy stops `merge check` with `UNCOMMITTED_CHANGES`. The line has no trailing slash, so it also ignores a symlink in the folder's place. Git's ignore rules don't reach Godot, whose editor loads the extension from the checkout's files, and nothing else needs it in the commit: the gate and `merge check` judge only tracked files, and only the editor routes use the extension. These editor routes never write it: while the checkout lacks it or holds an older copy they refuse with `SETUP_REQUIRED` before any change; run `godot-dev mcp addon --extension-only`, which installs it alone (`setup` does too, with its LFS pull and import). Each installed script ends in a `# godot-dev-sha256:` line, the hash of the lines above it, which is how godot-dev recognises its own copy; copies from before that line are recognised by a frozen list of hashes. The scripts install as one bundle, dated by the main script's `const VERSION`: godot-dev writes them when every copy is absent, current or a recognised older release, and writes none while any copy is edited or newer. A recognised copy at the shipped version with a different body counts as newer. An edited or unknown copy stops an editor route with `EXTENSION_UNRECOGNISED`. A newer bundle is reused only if the editor registers commands that accept the calls godot-dev sends, else the command stops with `EXTENSION_INCOMPATIBLE`. Either error names the script; run `godot-dev mcp addon --extension-only --replace-extension` to overwrite it.

`mcp addon` also installs the extension, by the same bundle rule as `setup`, and reports every script's outcome under `extension`. `mcp addon --extension-only` installs or updates the extension alone: no add-on release or download, no LFS pull or import, and an open editor is no bar, as its next bridge reloads the extension; it answers as `setup`'s `extension` step does. Its `note` names each script it skips while a copy is edited or newer. A write that fails partway puts back the scripts already written. If that rollback fails too, the error keeps its code and its cause holds the install failure and every rollback failure. Run `godot-dev mcp addon --extension-only --replace-extension` to overwrite those copies with the shipped scripts. If a directory or another non-regular entry occupies a script or folder path, both commands stop with `EXTENSION_PATH_BLOCKED`: move it out of the way, which `--replace-extension` won't do. The `.gd.uid` files Godot writes beside the scripts stay ignored with them.

The editor saves `project.godot` as it opens and quits, in its own form (comments dropped, `4096` written as `4096.0`). When that save changed no setting, `editor start`, `restart` and `stop` put back the file as `editor start` found it (its bytes recorded under `.tmp/godot-dev/`) and report `projectGodotRestored`, so an edit made before the editor opened, staged or not, stays.

`godot-dev setup` installs the `pre-commit` and `pre-merge-commit` hooks shared by all worktrees. Both run `godot-dev verify --quiet --staged` before Git creates the commit, on a checkout of what the commit records built under `.tmp/godot-dev/staged-tree/` and removed after, so an edit saved while the gate runs stays. The gate reads the hook's index, uses private Git metadata, checks out initialised submodules at their staged pins, and copies its packages from the checkout. Git LFS files take their content from the checkout's LFS store as reflinks; on a filesystem without reflinks (ext4, for one) each LFS file is copied whole. An LFS object the commit adds is hashed against its OID first, and a corrupt one stops the gate with `LFS_OBJECT_CORRUPT`; an object HEAD already records isn't rehashed, which would read the whole store on each commit. LFS extensions run as the checkout's config sets them. The tree's import cache is the staged gate's own, kept under `.tmp/godot-dev/staged-cache/` between gates, and each tracked file's time comes from its content, not from the checkout ([#341](https://github.com/benfeather/dotfiles/issues/341)). Godot trusts a file whose time its cache records and md5-checks any other, so a file keeps the last gate's time only when its bytes have the same sha256 as then (an LFS file's OID, so LFS files aren't read) and the cache still records that time. Any other file gets a time the cache doesn't record for it, so Godot checks it. A kept time trusts the checkout's LFS store: an object HEAD already records is keyed by its OID and never hashed, as the store's objects are content-addressed and treated as immutable, so a damaged object goes unnoticed until `git lfs fsck --objects` checks the store. An import that fails, needs a retry or is cut short drops the tree's cache rather than keep it, so no record of an output Godot never finished outlives the gate. A one-texture commit on a 2.1 GB LFS project takes about 2.5 s, against 14 s without the kept cache. The first staged gate in a checkout, or the first after one was killed, seeds the cache from the checkout's and pays for Godot rehashing the whole tree once. Deleting `staged-cache/` is always safe, and makes the next gate seed again. It loads its extensions and dev shell from the staged files. A refused commit's output ends with the tail of each failed step's output and a line naming those steps, so its last lines say what to fix. Git runs `pre-merge-commit` before it writes `MERGE_HEAD`, so that hook sets `GODOT_DEV_CONCLUDING_MERGE=1` to give the gate its merge treatment: `test --changed` runs every test. Run `godot-dev hooks install` to upgrade the hooks in an existing checkout. A commit hook in a godot-dev project checks and never changes what is staged: `merge` commits the merge through the hooks, and whatever a hook stages lands in that merge commit unchecked against the branch. A guard against such hooks was dropped as costing more than this convention ([#210](https://github.com/benfeather/dotfiles/issues/210)).

A Godot project in a subfolder of its repository is not supported (out of scope; run plain `godot` there): `hooks install`, `worktree add` (and with it committed exports) and `merge check` refuse it with `PROJECT_IN_SUBFOLDER`, `setup` installs no hooks for it and reports why under `hooks`, and its import is never seeded from another checkout.

`--setup` on `scene shot` and `scene trace` runs a script before capturing. Give its path inside the project as `res://`, a project-relative path, or an absolute path. Keep scratch scripts and their scratch preloads together under one `.tmp/<dir>/`, for example `--setup=res://.tmp/shot/setup.gd`. The private project links that directory at the same resource path.

## Project profile

A `godot-dev.json` beside `project.godot` is optional; `godot-dev init` writes one with the defaults. [project.schema.json](project.schema.json) describes every field, and unknown fields fail. Without one, godot-dev formats and lints GDScript with gdtoolkit, compiles scripts with warnings as errors, and runs every `*_test.gd` under `tests/` through the vendored GUT (`addons/gut/`).

Scenarios (multi-copy runs of the game), the naming policy and the editor ownership rules are opt-in fields of the profile.

`verify` and the commit hooks check Markdown links and 3D texture imports by default. Set `policies.links` or `policies.assets` to `false` to skip the corresponding step. Run `godot-dev check links` and `godot-dev assets audit` on demand with any profile.

The doc budgets (`policies.docBudgets`, `check docs` and the gate's `docs` step, which failed `DOCS_OVER_BUDGET`) were dropped: they tripped agents over a few tokens and kept no doc shorter. Keep docs short by review; no tool checks their size. A profile that still sets the key fails like any unknown key.

Use `godot-dev scenario run <name> --out <dir>` to save one run’s screenshots directly in `<dir>`, an output folder (see [Outputs](#outputs)). With several scenarios or `--repeat` above 1, each run writes into `<dir>/<scenario>_<iteration>/`, starting at 1 as in the job logs. The result lists each run’s shot folder.

`--seed N` pins the seed every copy plays. godot-dev passes `--seed` and `--out` to the game as the profile's `scenarios.seedFlag` and `scenarios.outFlag` (`--seed` and `--out` by default), after the recipe's own options, and passes the words after `--` to the game unread: `godot-dev scenario run <name> --seed 3 --out <dir> -- --skip-to night`. Either flag after `--` is refused with the command written out with it before `--`.

## Extensions

The profile's `extensions` lists modules that add operations and gate steps:

- `godot-dev/<name>` loads one bundled with the tool: `merge`, which adds `merge check`, the Godot checks for landing a branch (see [Landing](#landing)).

The `usage` extension (agent session accounting) was dropped because nothing ran it ([#347](https://github.com/benfeather/dotfiles/issues/347)): read token use from the harness's own usage views.

- A path loads one of the project's own TypeScript modules. It imports `define`, `z` and the helpers it needs from `'godot-dev'` (`outputPath` and `overwriteField` for a file it writes where its caller asks), which godot-dev links into the project's `node_modules/` on first load.

```ts
import { define, z } from 'godot-dev'

define({
  name: 'hive census',
  description: 'Count the hives in a level.',
  schema: z.object({ level: z.string() }).strict(),
  handler: (ctx, input) => ({ level: input.level }),
})
```

A project's operation defined with `job: true` is exclusive unless it says `exclusive: false`: like the built-in ones, it holds the checkout lease while it runs, so `job start` queues it (state `queued`) behind the checkout's other jobs, and the `godot-dev` commands it starts with `ctx.env` (an `engine run`) take the lease it holds rather than wait on it. It also takes `--mode gpu`, so the GPU captures it starts inherit the GPU rather than fail `GPU_NOT_INHERITED`; one whose own schema has a `mode` field keeps that field and gets no `--mode gpu`, so rename the field to give it GPU captures.

A project's operation whose job runs only the game, reading no Markdown file, says `readsMarkdown: false`, which its job records. `evidence pin` (and so `merge check`) then keeps the job's evidence when only `.md` files changed while it ran, as when an agent edits docs during a long sweep; a change to any other file still refuses it, as it does every job without the flag.

A project's own checks (its asset credits, a lint of its own conventions, its TypeScript tools) go in its extension as `defineVerifyStep` steps, not in godot-dev. An extension adds a step to the gate (`verify`, and so the commit hook) with `defineVerifyStep`:

```ts
import { defineVerifyStep, run } from 'godot-dev'

defineVerifyStep({
  name: 'python tests',
  when: ['asset_tools/**/*.py'],
  run: (ctx) =>
    run(['python3', '-I', '-m', 'unittest', 'discover', '-s', 'asset_tools', '-p', '*_test.py'], {
      cwd: ctx.ws.root,
      env: ctx.env,
      signal: ctx.signal,
    }),
})
```

The step runs beside the static steps, without Godot, and is reported and timed like them. It fails when `run` throws or returns a process result that didn't succeed. A full `verify` always runs it; under `--staged`, or with files named, it runs only when one of those paths matches a `when` glob. Its name and globs are part of the key verify keeps a pass under, and the tree in that key holds the files it checks, so a cached pass never hides a changed file. A name that is a built-in step's (`lint`, `format`, `links`…) or another project step's fails the extension's load with `DUPLICATE_STEP`.

### Selecting by change

`test`, `scenario run`, `scenario affected` and `check scripts` take `--changed` (the uncommitted change, untracked files included) and `--since REF` (from the merge base of REF and HEAD to the working tree, uncommitted work included), with one meaning, and select through one module, `src/change/`. A project in a subfolder of its repository selects by the change in its own folder alone. A change reaches everything when its reach can't be settled from the files: a merge being committed, a project file, GUT, a submodule, an added or deleted `.gdignore`, a file a run could load deleted, moved or retyped (judged on the side before the change), or a new uid or `class_name`. Otherwise it reaches the changed paths Godot loads; a change Godot loads none of (a page of docs, a file under a `.gdignore`) reaches nothing and selects nothing, which stands as nothing ran, saying why (an empty run fails wherever the caller named what to run). `check scripts` is the exception: format and lint read files without Godot, so it checks every changed script, those under a `.gdignore` too, as a full check would. An extension selects its own targets the same way (`paths: 'kept'` selects by every changed path rather than those Godot loads):

```ts
import { selectByChange, type Targets } from 'godot-dev'

const levels: Targets<string> = {
  noun: 'level',
  candidates: () => ['forest', 'cave'],
  reads: (level) => ({ has: (path) => path.startsWith(`levels/${level}/`) }),
}
// undefined without --changed or --since; else the names, and one line ("1 of 2 levels: ...").
const selection = selectByChange(ctx, input, levels)
```

A run of several cases (a sweep, a set of levels) reports them through the verdict module, as godot-dev's own runs do: `verdictOf` turns its cases into a verdict (passed, failed, or nothing ran), its tally line and its failure text (the first 10 failures, each with its point, measured value against its bound, time and replay command, the rest counted), and `requireVerdict` returns it or throws it as the given code. Nothing ran stands only given `nothingToRun`, the reason a selection by change gave; `expected` fails a run that reports fewer cases. Return `verdictData(verdict, cases)` in the result (`requireVerdict`'s failure carries it already), and `job inspect` and `job wait` show its tally line, and a `defineVerifyStep` whose result carries a failed verdict fails the gate. `requireVerdict`'s third argument adds a note after the failure text, such as what to do next, and details of the operation's own.

```ts
import { requireVerdict, type Case } from 'godot-dev'

const cases: Case[] = results.map((r) =>
  r.ok
    ? { name: r.level, ok: true }
    : {
        name: r.level,
        ok: false,
        failure: { point: r.why },
        replay: `godot-dev level sweep ${r.level}`,
      },
)
return requireVerdict({ noun: 'level', cases, nothingToRun: selection?.reason }, 'LEVELS_FAILED')
```

## Runtime

Engine runs take a slot of the repository's engine pool (shared with blender-dev's Blender runs; GPU runs also take the machine's GPU lease, sized to the card (`GODOT_DEV_GPU_SLOTS`, else its memory less 3 GB for the desktop, at 5 GB a drawn run, and at least 1: 2 on a 16 GB card; `doctor` names it; one run at a time while a game is open): one slot for a run that makes pictures and all of them for a timed one (`engine run --timed`, `--mode gpu --timed` on `render run`, `network run` or an extension operation, a drawn `scene trace`, a recipe marked `timed`), waiting for it with their checkout lease set down, so the checkout's commits, formatting and gate run meanwhile, and taking the checkout lease back ahead of the checkout's queue once the GPU is theirs, the card idle until the current holder finishes; if a holder takes 30 minutes, it fails `RESOURCE_BUSY` naming it; the lock order is the GPU, then the checkout lease, then engine slots: a launch inside a GPU holder, such as `render run --mode gpu`'s or `network run --mode gpu`'s `engine run`, inherits the GPU and sets nothing down, and one that would wait for the GPU inside a command holding a Godot slot (`render run` in software, `network run` without `--mode gpu`) or a handed-down checkout lease (an extension operation) fails `GPU_NOT_INHERITED` at once (as does blender-dev's `run --gpu` inside such a slot), saying to start that parent with `--mode gpu` (`render run`, `network run` or an exclusive extension operation), whose handler then takes the GPU before its checkout lease and hands both down (that wait can outlast a shell's foreground timeout, which kills the run, so start a drawn `scenario run` or `render run` with `job start` and follow it with `job wait`); a run that waits for either names who holds it each minute and when the holders change, and fails `RESOURCE_BUSY` naming them after its operation's `wait`, 90 s by default, `GODOT_DEV_SLOT_WAIT` seconds when set, or however long under `job start`; the checkout lease, the GPU lease and each launch's engine slots each get that wait afresh, and `GODOT_DEV_SLOT_WAIT` sets only the GPU and engine slot waits, never the checkout lease's), run in a private network namespace (Linux), on a private copy of the project's settings and cache, under a memory cap (`engine.memoryGB`, default 4). A capped run (`test`, `engine run`, imports and checks, a seed sweep's shards, a scenario run's copies together) claims what it is expected to hold, not its cap, of the machine's engine memory once its engine slots are granted (`engine.headlessClaimGB`, default 3, a headless process; each copy of a registered scenario with recent plays its peak for the way that copy draws (a `headlessClients` client headless), from `scenario-times.jsonl`, ×1.25 rounded up to 0.5 GB, else that way's default; a drawn process its whole cap; never over the cap, which still stops the run `MEMORY_LIMIT`; a run past its claim while the machine has under the memory floor available is stopped `LOW_MEMORY`, retryable, naming its claim, its use and the machine's memory, so a stale claim cannot exhaust the RAM the runs it admitted share; its record and wait messages name both), from one pool every tool and repository shares (RAM less 4 GB, 0 usable bytes on a host with no more than 4 GB so every capped run there runs alone, or `GODOT_DEV_MEMORY_BUDGET_GB`; 0 turns it off for every run at once, and conflicts with runs judged by a budget; every run at once judges it by one budget, so a run without the variable takes the running claims' budget and one whose variable differs fails `BUDGET_CONFLICT`): a run whose claim does not fit, or that finds others queued, waits its turn strictly first come first served, naming the holders as for slots, and `doctor` lists the pool under `engineMemory`; the wrappers (`render run`, `network run`) claim the one engine they expect (drawn, and headless) with their slot, while their own command runs under no cap; the editor waits its turn for a slot and a drawn claim, held until it closes, and runs under no cap, since a cap's kill would lose unsaved work; builds claim nothing. A launch inside a claim never queues, for slots, memory, the GPU or the checkout lease: one the claim covers starts at once, skipping the memory floor, and one that needs more takes what is free or fails at once, `RESOURCE_BUSY`, or `LOW_MEMORY` under the floor naming the claim it outgrew. Every refusal's `details` name what was refused (`refused`), who holds it (`heldBy`) and what to run instead (`instead`). A claim over the budget takes all of it and runs alone, saying so on stderr; a scenario's several copies claiming more than the whole budget are refused up front, `MEMORY_OVER_BUDGET`, naming the recipe's `headlessClients` and `memoryGB` as the fixes. A run's systemd scope's `MemoryMax` is at most RAM less 4 GB, so the kernel ends a run at its own scope, not by the system's OOM killer. Drawn runs (`scene shot`, `scene movie`, drawn scenarios, and an `engine run` given `render` software or gpu) start a private Xvfb display, so nothing opens on the desktop and a locked desktop doesn't matter. Each drawn with `--render gpu` (`scene shot`, `scene movie`, a drawn `scene trace`, `engine run`) is a GPU run as above: it takes the GPU lease, so under an extension operation it needs that parent's `--mode gpu`, or it fails `GPU_NOT_INHERITED`. Software rendering (llvmpipe) suits small scenes only: a scenario copy drawn in software that logs a second hitch over 30 s, or hitches of 5 s or more summing over 90 s, before its first step stops the run with a message to use `--render gpu`, rather than leave a large level to time out; one long frame, such as a shader compile, doesn't. This rests on the driver's log lines, its contract with `scenario run`: `Scenario: a hitch of N ms, at T s` for a frame of N ms, and a step as `Scenario: PASS <check>`, `Scenario: FAIL <check>` or, for a wait met, `Scenario: <what>, at T s`. An `engine run` is headless by default (Godot gets `--headless`); inside `render run` it draws on that run's display, which `render run` marks in `GODOT_DEV_DISPLAY`. One that still finds no display stops with `DISPLAY_UNAVAILABLE`. Unless given `allowErrors`, an `engine run` also stops at its first `SCRIPT ERROR` rather than wait out its timeout, and so does every operation that runs one of godot-dev's own runners (`scene shot`, `scene movie`, `scene trace`, `scene inspect`, `scene rig`, `scene clips`), failing and naming that error even when the runner then reports success. A passed `engine run` shows the run's own output, so a probe's `print` lines come back without a second read of its log: the log without Godot's boilerplate (banner, driver lines, editor and import progress, leaks at exit), up to 80 lines with a count of the rest. `--grep PATTERN`, a JavaScript regular expression (one alternation for several patterns), shows the log lines it matches instead, in the result's `lines` and, when the run fails, in its error too. A `test` run of 20 files or more splits them into shards of at least 10 played at once (at most `tests.shards`, default 4, and no more than the pool's slots and engine memory budget hold, whatever is free: a shard that can't start yet queues like any launch), each a GUT process with its own private project, slot and claim, balanced by each file's recent seconds from `.tmp/godot-dev/gut-times.jsonl` in the main checkout, and merged into one result (a run inside an engine slot or memory claim it inherits, such as `merge-tests` inside a held grant, plays in one process); a shard that fails as a whole (a hang, a crash, a cap, a rejected launch) stops the others, a queued one leaving its queue, and the run fails naming that shard first, then those it stopped, with the verdicts they gave (a stopped shard's are those GUT had printed), while a failed assertion stops none; a rejected launch stays the run's error, its code and `retryable` kept (`RESOURCE_BUSY` and `LOW_MEMORY` are the machine's, to run again) with those verdicts under its details' `run`; its `logs/gut.log` holds each shard's `logs/gut-<n>.log` under its name and its `gut.junit.xml` their reports. A `test` run's log (`logs/gut.log` in its job) holds the tests' own output, `print` lines and all, beside GUT's, and `test --grep PATTERN` returns the lines it matches the same way; `.tmp/` holds a `.gitignore` of `*`, so `rg` searches its logs only with `-uu`. A test writes scratch under `res://.tmp/`: in a test run's private project that is a link to the job's `scratch/` folder, which stays with the job, and the result names it when a test wrote there. `user://` is the game's own user data, shared by every run and the player's saves. They pin the Vulkan driver themselves, so `VK_ICD_FILENAMES` and `--gpu-index` don't pick it: `GODOT_DEV_VULKAN_SOFTWARE` and `GODOT_DEV_VULKAN_GPU` name the driver's ICD JSON instead. State, jobs and logs live in the project's `.tmp/godot-dev/`.

`job start` runs the job in a detached worker with its own process group. Ending the command that started it, ending `job wait`, or pausing the agent at a usage limit does not by itself cancel the worker. Resume with the same job ID in that checkout. A harness or machine shutdown can still signal or kill the worker.

Use `job inspect` to see the recorded `cancellation` and any separate `cancelRequest`. A `job cancel` request records the caller's PID, PID namespace and request time. The worker records a shutdown signal it actually received (`SIGTERM`, `SIGINT` or `SIGHUP`), with the sender unknown. Both entries can appear on the same job, including when a stop request races with completion. If the owner disappears before recording an outcome, the job is interrupted. Older records may have no attribution. Engine pool waits do not establish a cancellation cause. Confirmed resource failures such as `RESOURCE_BUSY`, `MEMORY_LIMIT` and `LOW_MEMORY` are reported through the operation result.

When `setup` finds an absent or empty `.godot/`, it can seed its private import project from a complete cache in a checkout at the same commit. It copies the imported assets, class cache, UID cache and filesystem index, then runs Godot to revalidate them before publishing the cache. The result reports the source checkout in `import.seededFrom`. A cold import gets up to ten minutes of engine time per attempt after it acquires a slot.

Before `test` and other cache-aware engine operations start, godot-dev checks for missing imports and changes to sources or `.import` settings. It refreshes stale imports headlessly. If the editor owns the cache, follow the error’s instructions to run `godot-dev editor refresh`. A post-import script (the `EditorScenePostImport` a `.import` file names in `import_script/path`) is not part of Godot's own staleness check, so every headless import (`import`, `setup`, and the refresh before a run) also reimports each source whose post-import script's contents differ from the hash recorded in `.tmp/godot-dev/post-import-scripts.json` at the last import, and `import` lists them under `postImportScripts`. Only the script's own bytes are tracked, not the files it preloads or loads: after editing one of those, reimport its sources by hand with `rm .tmp/godot-dev/post-import-scripts.json && godot-dev import`, which reimports the sources of every post-import script. `doctor`'s `imports` check names a changed script under `postImportScripts`, with its sources among the stale assets. A script's hash is taken before the import and recorded only if the import wrote each of its sources output of its own (its `.import` not `valid=false`, and its imported files and `.md5` rewritten since the import began: a `_post_import()` that returns null rewrites only the `.md5` and keeps the old scene), so an edit made during the import, or a failed import, leaves the script pending: `doctor` and `STALE_IMPORTS` keep naming it, and `import` lists it under `pendingPostImportScripts` with the fix. With an editor open, which owns the cache, godot-dev edits none of its import files and leaves a changed script pending: `import` lists it under `pendingPostImportScripts`, and the gate and a run before Godot starts refuse with `STALE_IMPORTS`, each naming the fix: close the editor and run `godot-dev import`. Reimporting the sources in the editor updates its cache meanwhile, but godot-dev keeps the script pending until its own import, as it can't tell which version of the script the editor ran.

The Nix package puts gdtoolkit, ffmpeg, ImageMagick, fontconfig, Git, Node (for the MCP bridge) and, on Linux, Xvfb after the user's own PATH, so a project's dev shell wins. The Godot MCP server is pinned in the workspace's catalog; `mcp addon` installs the matching editor add-on into a project.

## Develop

From the Dotfiles root, after `bun install --frozen-lockfile`:

```sh
bun run check                                   # format, lint, typecheck, tests
cd tools/godot-dev && bun --bun ../../node_modules/.bin/vitest run tests/scene/scene.test.ts
```

The unit tests use a fake engine; `godot-dev selftest` is the check against a real Godot (`--gut DIR` adds the GUT checks); its cleanup removes its fixture's pool folder from `~/.cache/godot-dev/slots/` once its runs have ended. `nix flake check` runs the same gate.

The source has a folder per feature (`src/scene/`, `src/scenario/`, `src/mcp/`, ...), mirrored by `tests/`, one module a concern, each operation registered by `src/registry.ts`; shared execution lives in `src/core/`, the detached workers in `src/workers/`, and the engine controls (slots, GPU lease, memory, jobs) in `tools/dev-runtime`; `gd/` holds the GDScript runners the engine loads as `res://godot_dev_tools/`.
