# Performance

Frame time, hitches and scale. Budgets belong to the design (`game-dev`'s specs). This doc covers measuring against one and meeting it.

## Budgets

- **A frame lasts** 16.7 ms at 60 Hz, 33.3 ms at 30 Hz and 8.3 ms at 120 Hz. The CPU and GPU work in parallel, so a frame costs whichever of them is slower, not their sum.
- **Each feature gets a budget at its worst case**, for example: "the AI adds at most 0.6 ms a physics frame with 40 agents awake". State how it's measured and what to cut if it's over.
- **Measure on the target hardware**, such as a Steam Deck at 33.3 ms for a PC game that targets it, in a drawn run with the release renderer settings. Software rendering and headless runs say nothing about frame time.

## Measuring

1. **Find the bound side.** If the frame is slower than the CPU's process and physics times, the GPU is the bottleneck. The editor's Visual Profiler splits the two per frame. Fewer draw calls help a CPU-bound frame, since draw submission is CPU work.
2. **Time your own steps** with `Time.get_ticks_usec()` around the code, summed across `process_frame` and `physics_frame`. Report the mean, p95 and max over a fixed window that includes transitions. Run it with `godot-dev engine run --render gpu --timed` (`timed: true` for a scenario recipe).
3. **Count draw calls and objects**: `RenderingServer.get_rendering_info()` totals 3D only and reads 0 for the first 2 frames. For 2D or per-viewport counts, sum `viewport_get_render_info` over every viewport and the visible, shadow and canvas passes.
4. **Compare before and after** on the same scene, seed and camera path. Keep a change only when it measurably helps.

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

- **`Performance.TIME_PROCESS` and `TIME_PHYSICS_PROCESS`** report the slowest step of the last second, updated once a second. Reading them every frame overstates both the mean and the p95. Time steps with `Time.get_ticks_usec()` instead.
- **`viewport_get_render_info` after `force_draw`** counts only the visible pass, so a MultiMesh or a GridMap octant counts once.
