# Testing

Godot work is checked at three levels. What a test asserts, how it's named and whether it earns its place are `coding-standards`' rules. This doc covers the engine mechanics.

| Level                | Covers                                                                                 | Runs                                            |
| -------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------- |
| **Unit tests** (GUT) | `RefCounted` brains and core systems: rules, saves, networking state, game state       | in milliseconds, headless, in one Godot process |
| **Scenarios**        | a real scene or level driven to a state and measured, including host and client copies | in seconds, headless or drawn                   |
| **Playtest**         | feel and look                                                                          | by the human ([verify.md](verify.md))           |

## Unit tests with GUT

- **Pin GUT to the engine.** GUT 9.7.1 on the `godot_4_7` branch supports 4.7, while `main` and the Asset Library track 4.6. 9.5.x supports 4.5. Use GUT's compatibility table, not the newest release.
- **Read the verdict**: a name that matches no test fails `NO_TESTS`, and a run that plays no test fails `TESTS_FAILED`, unless `--changed` or `--since` reached none.
- **Scratch files** go under `res://.tmp/`; `user://` holds the game's real saves.
- **Build the smallest tree.** A brain is created with `.new()`, outside the tree. A node that needs the tree uses `add_child_autofree`. Load at most one scene, and never the main scene. A test that needs a level is a scenario.
- **Step time** by calling `_physics_process(delta)` with the delta you want, or by counting frames. Never sleep. Await real frames only where the engine itself must run, such as physics queries and tree notifications, and as few as it needs.
- **Expect provoked errors** with `assert_push_error` or `assert_engine_error`.
- **Leave globals as you found them**: autoload state, `Engine.time_scale`, input actions.

GdUnit4 is the alternative; use whichever the project already has. Check its compatibility table for the exact engine patch. Its `scene_runner` drives one scene with simulated frames and input.

## Scenarios

A scenario starts the game in a set state, drives it, and asserts on measurements. It's the check for scene wiring, levels and multiplayer, none of which unit tests can reach.

- **Set state with debug commands.** A node present only in debug builds exposes flat commands, such as teleport, spawn, set the clock, give an item or freeze a target. A scenario calls them and so does the human. Host-only commands refuse a client's call. Release builds never contain the node (`OS.is_debug_build()`). Document each command beside the feature it tests.
- **Wait for a condition, then assert** ([verify.md](verify.md)), holding nodes by `WeakRef` across long waits. When comparing copies, compare against the host's state at the same moment, within the system's own tolerance, not "within a frame".
- **Measure shots by region**: a scenario that saves shots names the regions that carry its claims (a lamp's pool, a sign, a floor patch) and checks them with `godot-dev image stats` or `image diff`, so the run passes on numbers.
- **Keep each scenario inside its budget** (`scenarios.checkBudget`, `shotBudget`): split a shot scenario that covers several subjects into one recipe each.
- **Play faster than real time** with the profile's `scenarios.pacing`. Copies over a network can't be stepped, so the game needs a speed option (`pacing.speedFlag`) that raises `Engine.time_scale` and `physics/common/physics_ticks_per_second` together. Mark a recipe `realTime: true` only when it reads the wall clock, and say why in its driver. Either way, keep time in the game's clock, and wait for conditions, not seconds.
- **End cleanly**: quit through the tree ([audio.md](audio.md) has the audio case).

## Multiplayer scenarios

GUT's peer is the server, so it can't test replication. Run real copies instead:

- one host and one or more clients as **separate processes**, each with its own log and, when they draw, its own display;
- a **late joiner**, which connects after the host has changed state and must see the same world;
- a **leave and rejoin**, and the **host quitting**.

Each copy asserts its own view. The project supplies the network flags and the ready signal, since they're specific to the game.

## Traps

- **Heavy procedural builds in one GUT process** can segfault after several runs (4.7). Run them as scenarios in separate processes.
- **A headless and a drawn run** pace frames differently, so frame-dependent measurements (IK offsets, timings) differ between them. Measure each claim in the mode it's made for.
