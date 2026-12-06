# Architecture

Where code lives in a Godot project, how nodes talk, and how long-lived work survives the tree. The design vocabulary (deep modules, seams) is `codebase-design`'s.

## Scenes and nodes

- **A scene runs on its own.** Its parent injects what it depends on, through `@export` or by setting it before `add_child`. It never fetches them with `get_parent()` or an absolute path. Report missing setup with `_get_configuration_warnings()`, and guard runtime invariants with `assert()`, which release builds strip.
- **Call down, signal up.** A node calls methods on the children it owns, and a child tells its parent through a signal. Siblings talk through their common parent. A signal fits where the emitter must not know its listeners. Between an owner and the node it owns, a direct call is clearer.
- **Node references**, in order of preference: `@export`, then `%UniqueName`, then `@onready var x: T = $Path`, then `get_node()`. Keep `find_child()` for imported models.
- **Tree changes**: set a node's properties before `add_child`. From a physics or signal callback, change the tree with `call_deferred`. Free with `queue_free()`, which is already deferred.
- **Each callback has one job.** `_process` only presents: visuals and interpolation. Rules, movement and physics go in `_physics_process` (60 ticks a second by default), and input in `_unhandled_input`. Periodic work runs on a `Timer` or a signal, not a counter in a per-frame callback.
- **Groups are global to the tree**, so prefix group names. A group added at runtime (`add_to_group`) isn't saved with the scene unless `persistent` is true, and a group's node order isn't guaranteed. `call_group` is for broadcasts. A contract between nodes is a typed signal, because `call_group` ignores a target that lacks the method.

## Logic, data and globals

- **Brain and shell.** Logic is a `RefCounted` brain inside a thin `Node` shell. The brain holds the rules and is fed plain values. The node reads the scene, calls the brain and applies the result. The brain runs headless, so it is the test seam.
- **Data**: plain data is a `RefCounted`. Data that is saved or edited in the Inspector is a `Resource`, and a `Resource` holds data, not behaviour. Resources are shared by reference, so call `duplicate_deep()` (4.5+) or set `resource_local_to_scene` before changing one per instance. Changing a loaded resource in memory doesn't save it back to its `.tres`.
- **Sharing code**: share through a component node or a thin `@abstract` base (4.5+). Extract a base only once two types use it the same way. Prefer a component over an inherited scene, whose children change silently when the base scene changes.
- **Globals**: an autoload is a self-contained global system, such as audio, saves or the network session. Autoloads load before the main scene. A stateless helper is a `static func`, shared state is a `static var`, and shared data is a `Resource`.
- **Loading**: `preload` an asset the script always needs. `load` or `@export` one that can be swapped, or one that would make a preload cycle.
- **Large populations** (thousands of bullets, foliage, crowds) can bypass nodes through the servers (`RenderingServer`, `PhysicsServer3D`), at the cost of managing RIDs by hand. Profile first ([performance.md](performance.md)).

## Lifetimes

- **After every `await`**, check `is_instance_valid(self)` and each node you use before touching them. An `await` on a signal has no timeout. Where the signal might never come, wait through a tween (4.7): `tween.tween_await(sig).set_timeout(2.0)`, then `await tween.finished`, which fires on the signal or the timeout.
- **Lambdas** belong to the script that created them, not to the nodes they capture, so they can outlive those nodes. A `RefCounted`'s lambdas capture parameters, never members that lead back to it, since that cycle leaks. Pass values in, or use `bind`.
- **Each `func():` is a new `Callable`**, so `is_connected` can't find it again. Keep a lambda you will disconnect in a variable.

## Work that spans frames

The main thread has 16.7 ms a frame at 60 Hz. A long synchronous build in `_ready()` freezes the game, and in multiplayer a long freeze drops peers ([multiplayer.md](multiplayer.md)).

- Spread a long build over frames with a pacer that awaits between steps in slices of about 25 ms. Build pure-data plans on `WorkerThreadPool`, and only add nodes on the main thread.
- Callers can't assume the work is done when `_ready()` returns. Emit a `built` signal, and have callers `await` it.
- A node made but not yet added, held only by a coroutine's locals, leaks if the owner is freed mid-build. Keep such nodes in a field and free them on `NOTIFICATION_PREDELETE`. Test the orphan count one frame after a free.
- Making work asynchronous changes the order things initialise in, and that surfaces bugs that ordering used to hide. Test that a paced build produces the same result (a hash) as building it all at once.

## Traps

- **Signal arguments** aren't checked against the declaration at `emit()`. A mismatch errors only in the handler, at emit time. Typed handler parameters catch it.
- **`bind()`** appends its arguments after the signal's. `unbind(n)` drops the signal's last `n`.
- **Typed `Dictionary.has()`** (4.4+): a key of the wrong type is an error, not `false`. Convert the key first.
- **Typed dictionaries** (4.4+) need both type arguments, and nested typed collections (`Dictionary[String, Array[int]]`) aren't supported. `get()` still returns `Variant`, so type the receiving variable.
- **Nested typed constants** (4.6–4.7, godot#88753): `godot-dev check types` fails them.
- **Variadic functions** (4.5+): the rest parameter is `...args: Array`. A typed `Array[int]` isn't supported there.
- **`global_position` before `add_child`** is resolved against no parent. Set the local `position`, or set the global one after adding the node.
- **`_ready()`** runs once, at the first entry into the tree, not on every entry. A freshly instantiated scene has its children before it enters the tree.
- **Traits** don't exist in 4.7. The trait proposals were closed unmerged.
- **`uid://` autoloads** (4.7): the autoload dialog writes `Name="*uid://…"` to project.godot. On a first import, before the UID cache resolves it, the analyzer types that autoload as a bare `Node`, so every script reading its members fails `Cannot infer the type`, then passes on a retry. Name each autoload by its `res://` path, rewriting what the dialog wrote. Upstream: [godot#119100](https://github.com/godotengine/godot/issues/119100).
