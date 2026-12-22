# Performance

Frame time, hitches and scale. Budgets belong to the design (`game-dev`'s specs). This doc covers measuring against one and meeting it.

## Budgets

- **A frame lasts** 16.7 ms at 60 Hz, 33.3 ms at 30 Hz and 8.3 ms at 120 Hz. The CPU and GPU work in parallel, so a frame costs whichever of them is slower, not their sum.
- **Each feature gets a budget at its worst case**, for example: "the AI adds at most 0.6 ms a physics frame with 40 agents awake". State how it's measured and what to cut if it's over.
- **Measure on the target hardware**, such as a Steam Deck at 33.3 ms for a PC game that targets it, in a drawn run with the release renderer settings. Software rendering and headless runs say nothing about frame time.

## Before and after: `scene bench`

`godot-cli scene bench` plays a scene along camera segments, uncapped and offscreen, and reports each segment's frame times, hitches, draw calls and logged errors. Use it to judge any change to a scene's cost. The bench file is `scene walk`'s path file ([captures.md](captures.md)) plus `targets`, the most each metric may be, and `warmup`:

```json
{
  "scene": "res://levels/town.tscn",
  "setup": "res://tools/bench_hook.gd",
  "targets": { "mean_ms": 16.7, "p99_ms": 25, "max_ms": 50, "errors": 0 },
  "segments": [
    { "name": "market", "speed": 4, "keys": [{ "at": [0, 2, 20] }, { "at": [0, 2, -20] }] }
  ]
}
```

1. Before the change: `job start "scene bench" -- bench.json --resolution 2560x1440 --out .tmp/bench/before`.
2. After it, with the same file and resolution, into `.tmp/bench/after`.
3. `scene bench compare .tmp/bench/before/report.json .tmp/bench/after/report.json`. Keep the change when what it was meant to improve is `better` and nothing is `worse`.

- **Read the spread.** A number is the median of 5 runs, with the lowest and highest run in brackets. `(noise)` means that the runs can't tell the sides apart, not that they are equal: bench both again on a quieter machine, or with more `--runs`. Do the same when `notes` says that the machine was busier for one side.
- **A target is missed only when every run misses it.** `undecided` is no pass: one is too close to call, or not measured.
- **Find the bound side.** `draw_ms` far above `render_cpu_ms` is the CPU waiting for the GPU. macOS gives no `gpu_ms` (4.7, Metal), so this is the only sign of a GPU-bound frame there. A GPU-bound mean doesn't move for a CPU saving.
- **A hitch in every run is the scene's**, one in a single run is the machine's. Each says its time in the segment and how much its slow part took. The first use of a material shows in `pipelines`; one already in view during the warm-up doesn't.
- **What it leaves out**: presenting, and quality settings that game code gives the root window once the scene runs. The project settings' own are copied.

## Measuring one system

1. **Find the bound side**, with `scene bench` or the editor's Visual Profiler, which splits CPU and GPU per frame. Fewer draw calls help a CPU-bound frame, since draw submission is CPU work.
2. **Time your own steps** with `Time.get_ticks_usec()` around the code, summed across `process_frame` and `physics_frame`. Report the mean, p95 and max over a fixed window that includes transitions. Run it with `godot-cli engine run --render gpu --timed` (`timed: true` for a scenario recipe). A whole frame's time includes presenting the window: draw offscreen ([below](#drawing-offscreen)) to keep that small, and say with each number whether presenting is in it.
3. **Count draw calls and objects**: `RenderingServer.get_rendering_info()` totals 3D only and reads 0 for the first 2 frames. For 2D or per-viewport counts, sum `viewport_get_render_info` over every viewport and the visible, shadow and canvas passes.
4. **Compare before and after** on the same scene, seed and inputs, several runs a side. Keep a change only when it measurably helps.

## Drawing offscreen

Presenting a window costs CPU time that grows with the window's size. On Linux's private Xvfb display a 1920x1080 window can cost more than its frame, and the GPU looks idle meanwhile. `godot-cli`'s own captures (`scene shot`, `views`, `walk`, `movie`) already present a small window. A script of your own under `engine run --render gpu` that captures or times a large picture does the same: pass `--resolution 320x180` and draw into a `SubViewport` of the picture's size.

```gdscript
extends SceneTree

const FRAMES := 60


func _initialize() -> void:
	_run.call_deferred()


func _run() -> void:
	var frame := SubViewport.new()
	frame.size = Vector2i(1920, 1080)
	frame.render_target_update_mode = SubViewport.UPDATE_ALWAYS
	root.add_child(frame)
	frame.add_child((load("res://levels/arena.tscn") as PackedScene).instantiate())
	RenderingServer.viewport_set_measure_render_time(frame.get_viewport_rid(), true)
	var gpu_ms := 0.0
	await RenderingServer.frame_post_draw
	for _frame: int in FRAMES:
		await RenderingServer.frame_post_draw
		gpu_ms += RenderingServer.viewport_get_measured_render_time_gpu(frame.get_viewport_rid())
	print("gpu %.2f ms a frame, presenting not included" % (gpu_ms / FRAMES))
	frame.get_texture().get_image().save_png("res://.tmp/frame.png")
	quit()
```

- **GPU time** from `viewport_get_measured_render_time_gpu()` is that viewport's drawing alone, so it never includes presenting. Sum it over every viewport that draws. It reads 0 on macOS (Metal, 4.7).
- **Quality settings don't carry over**: the project's anti-aliasing, 3D scaling and HDR 2D settings apply to the root window only. Copy the ones the picture needs onto the `SubViewport` (`msaa_3d`, `use_taa`, `scaling_3d_mode`, `use_hdr_2d`).
- **The scene isn't `current_scene`**, which Godot allows only for a child of the root, and `get_window().size` is the small window's. A scene that depends on either is shot with `godot-cli scene shot`, which keeps both.

## Levers

- **Spikes before averages.** A hitch reads worse than a lower mean frame rate. Common causes are shader compilation, synchronous loads and a long `_ready()`.
- **Shader stutter**: 4.4+ uses ubershaders while pipelines compile, and 4.5+ can bake shaders at export. Warm up new materials behind a loading screen.
- **Loads**: use `ResourceLoader.load_threaded_request` and poll `load_threaded_get_status` until it's done, then get the result once.
- **Long builds** are spread across frames and worker threads ([architecture.md](architecture.md)).
- **Many objects**: MultiMesh for repeated meshes ([rendering.md](rendering.md)), occlusion culling for indoor levels, visibility ranges for distance, and the servers for thousands of simple entities.
- **The hot path allocates nothing per frame**: reuse arrays and dictionaries across frames rather than building new ones.
- **Pooling** helps only when instancing shows up in the profile. A pool is prewarmed and capped, resets the full state of each object (physics, signals, timers, visibility), and has a stated rule for overflow. Hiding a node and stopping its `_process` leaves its physics and signals running.
- **Stagger work**: run AI decisions and perception every few frames, staggered across agents, and cache expensive queries. Budget a fixed number of path queries per frame. A navigation query on a large surface can cost around 80 µs (4.7).

## Traps

- **An uncapped frame of a `godot-cli` run reads 8.3 ms or more on macOS**, even with vsync off, while the root viewport is presented (4.7). Take the root off it: `RenderingServer.viewport_attach_to_screen(root.get_viewport_rid(), Rect2(), DisplayServer.INVALID_WINDOW_ID)`.
- **`OS.delay_msec()` overshoots on macOS**: 120 ms took about 230 ms in a run with no window (4.7). Time what it did rather than trust its argument.

- **`Performance.TIME_PROCESS` and `TIME_PHYSICS_PROCESS`** report the slowest step of the last second, updated once a second. Reading them every frame overstates both the mean and the p95. Time steps with `Time.get_ticks_usec()` instead.
- **`viewport_get_render_info` after `force_draw`** counts only the visible pass, so a MultiMesh or a GridMap octant counts once.
