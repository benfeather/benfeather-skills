# Captures

Two `godot-cli` commands capture a scene for review: `scene views` shoots before and after stills from fixed cameras, and `scene walk` records a camera path through a map and flags frames worth a look. Both run as jobs (`godot-cli job start "scene views" -- …`, then `job wait`) and draw with `--render gpu` for the game's real look. Each command's `--help` lists its flags and outputs.

## The setup hook

Both commands draw the scene offscreen at full size and add their own camera. A project with no special boot needs no hook. A project whose look or state needs setting up gives one script, `setup` in the views or path file (or `--setup`), with any of these methods. Each is optional and may `await`:

- `mount(frame: SubViewport) -> Node`: build the project's own view inside the frame (a post-process container and its SubViewport), and return the node that the scene and camera go under.
- `prepare(scene: Node)`: runs before the scene enters the tree, to set a seed or a clock.
- `setup(scene: Node)`: runs once the scene is in the tree, for example to wait for it to build.
- `apply_view(view: Dictionary, camera: Camera3D)`: runs per view, or per walk state, after the camera is placed. It applies the view's own keys (`time`, weather) and waits for the project's own settling. It may move the camera for a place form of the project's own.

Put a scratch hook and its files under `.tmp/<dir>/` and pass `res://.tmp/<dir>/hook.gd`.

## Before and after: `scene views`

A views file names the scene, the hook, the lens (`fov`, `near`, `far`), the settle's tuning and the views. Each view has a `name`, `at` with `look` (or `yaw` and `pitch` in degrees), an optional `fov` and `concept`, and keys of the project's own.

1. Before the change, shoot into one folder: `scene views views.json --render gpu --out .tmp/look/before`.
2. After the change, shoot into another, naming the first: `--out .tmp/look/after --before .tmp/look/before`.
3. Read `after/sheet.png`. It has one row per view: concept, before, after.

Each view waits for its picture to converge. A slow drift of the whole picture, such as auto-exposure or GI catching up after `apply_view` moves the clock, counts as not converged, and may run to four times the cap (600 frames by default). A view with real motion (water, foliage) stops at the cap itself. When the cap runs out first, the shot says `NOT settled`. If `settle.drifting` is true for that shot in `views.json`, raise `settle.cap`, or speed up the exposure in `apply_view`. Raise `lead.first` when something run-wide is still catching up on the first view. `views.json` holds each shot's settle and luma. `--gpu-time` adds GPU ms per frame, the drawing alone with presenting not included (macOS's Metal driver measures none). Add `--timed` only when the frame time is the result.

## A whole map: `scene walk`

A path file names the scene, the hook, the lens, optional `states` and the `segments`. Each state is a name plus keys that the hook's `apply_view` applies, such as `time`, and the walk runs once per state. Each segment has a `name`, `seconds` or `speed` (m/s), and `keys`, the waypoints. Each waypoint has:

- `at`;
- `look` (a target point), or `yaw` and `pitch`, or neither to face along the travel;
- `hold` seconds, standing still;
- `spin` seconds, turning 360°.

Read the output in this order:

1. The text result counts the flags by kind and lists the first 30. The `flagged-NN.png` sheets tile every flag, numbered as in `report.json` and captioned with its kind, frame, place, region, state and segment. Each shows its peak frame. `blink` and `still` put the frame before it first. `run-flicker` adds the repeat's frame and a heatmap of where the two differ (red, then yellow as the change grows).
2. `sheet-NN.png`: 16 sampled frames each (`--stride-m 2` by default, or `--every N`), captioned with frame, time, place, yaw and pitch.
3. `report.json` for every flag, its sheet and its images, and `manifest.json` to place any frame in the world. `walk.mp4` is for the human.

`frames/NNNNN.jpg` keeps, at full size (`image crop` zooms one), the sampled frames and those a flag names or is tiled from. `manifest.json` gives every other frame a null `image`. To see one of those, walk its segment again with `--segment NAME --every 1`, which keeps every frame. A walk of 10,000 frames at 960x540 leaves hundreds of MB, and needs a few GB free while it draws.

The walk draws twice to check for run-to-run flicker. `--repeat=false` halves the cost and skips that check. The engine steps a fixed time per frame, so both runs match frame for frame only when they reach each cut on the same frame. A setup that waits on real time (an asynchronous build or load) takes a different number of frames each run. The first run therefore holds `lead.slack` extra frames at each cut (default 120). When `runs` says `NOT aligned`, the check is skipped: raise `lead.slack` above the frames it names.

## Walk flags and their false positives

Every threshold is a `--tune KEY=VALUE`. `report.json` lists them with their defaults. Treat a flag as a place to look, not a verdict.

- **Wind and clouds**: both runs draw the same frame when these run on the engine's time (a shader's `TIME`, `_process`'s `delta`) and a fixed seed. Driven by the wall clock (`Time.get_ticks_msec()`) or an unseeded phase, they differ each run. `run-flicker` lets a few pixels of that pass (`--tune runSway=0` lets none); for more, freeze or seed them in the hook's `prepare`.
- **Near props**: `blink` skips geometry within about 10 times the metres the camera moves in a frame, at 1280x720 (3 m at 3 m/s and 10 fps; 1 m at 30 fps). A higher `--fps` shortens that distance, so it both judges nearer props and has fewer to flag. To check a prop that close, `hold` beside it: nothing is skipped while the camera stands.

| Kind          | Finds                                                                                                                                                           | Also flags (false positives)                                                                                                                                                              | Misses                                                                                                                                                                                    |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `run-flicker` | Blocks that differ between the two runs' same frame: unseeded randomness, async loading, physics that diverge.                                                  | Anything not seeded that moves more than `runSway` pixels (4, in the frame shrunk 4x) between runs: a strong wind, fast clouds, GPUParticles without `use_fixed_seed`.                    | Flicker that repeats identically every run, and a pattern so fine that each run shows both its shades within `runSway` pixels, when each shade covers as much in both runs.               |
| `blink`       | A block that differs from the frames before and after it while those two agree, around it too: one-frame flashes, popping lights, z-fighting that alternates.   | Specular sparkles (often real); props just past the near distance above, on a walk line through dense ones; bright lights a few metres off, passed while the camera both moves and turns. | Flicker slower than a frame either way; steady shimmer; a pop nearer than the near distance while the camera moves; and one at the frame's edge that neither frame beside it has in view. |
| `still`       | Change while the camera holds (a `hold`): flicker, or anything animating.                                                                                       | Animated content: water, foliage in wind, particles, moving NPCs. Hold where nothing should move.                                                                                         | Change during camera motion.                                                                                                                                                              |
| `hole`        | Pixels at least `holeMargin` degrees below the horizon where an unshaded geometry-only view draws nothing: missing floor, culled backfaces, gaps between tiles. | The map's own edge or a cliff drop that is closer than about `1.7 m / tan(holeMargin)` at eye height, and transparent surfaces drawn with near-zero alpha.                                | Holes covered by a transparent surface, and anything above the horizon.                                                                                                                   |
| `black`       | Covered pixels below the horizon drawn near-black (`blackLuma`), over at least `blackBlocks` blocks.                                                            | Night, interiors, deep shadow. Raise `blackBlocks`, or ignore it for dark states.                                                                                                         | Dark but not black errors.                                                                                                                                                                |
| `stretch`     | Blocks of parallel streaks running more than `streakLevel` degrees off horizontal, beside another streaking the same way: planar-projected cliffs, smeared UVs. | Vertical stripes by design: fences, blinds, corrugated metal, rain, tree bark close up.                                                                                                   | Horizontal stretch, which looks like a floor foreshortened at a grazing angle; set `streakLevel=0` to count it.                                                                           |
