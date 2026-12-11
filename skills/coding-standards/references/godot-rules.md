# GDScript

Godot 4 with static typing throughout, and every warning raised to an error ([godot-setup.md](godot-setup.md)). Style follows the official GDScript style guide; the formatter and linter enforce its mechanics. Architecture, lifetimes, engine traps and the mechanics of running tests are the `godot` skill's.

## Typing

- Every variable, parameter and return is typed. `:=` only where the right-hand side states the type (`Vector3.ZERO`, `Foo.new()`); otherwise annotate.
- Collections are typed: `Array[Enemy]`, `Dictionary[StringName, int]`.
- Anything returning `Variant` gets an explicit type: `var count: int = counts.get(key, 0)`. Use the typed math helpers (`absf`, `clampi`, `maxf`, `mini`) over `abs`, `clamp`, `max`, `min`.
- Ids and dictionary keys are `StringName` (`&"jump"`).
- Cast with `as` only where the type is guaranteed; otherwise branch with `if node is Enemy:`.

## Naming and layout

- A reusable script has a `class_name`, and its file is that name in snake_case. A script used only by its own scene may stay unnamed.
- Signals are past tense (`died`, `health_changed`). Handlers are `_on_<node>_<signal>`.
- Booleans start with `is_`, `can_` or `has_`. Enum types are singular, with unprefixed members.
- `and`, `or` and `not` over `&&`, `||` and `!`.
- A variable used by one method is a local.
- Methods follow the members gdlint orders: static methods, built-in virtuals (`_init`, `_ready`, `_process`, …), overrides, public methods, private methods, then inner classes.
- A class used by other scripts lives in its own file, never as an inner class.

## Comments

`##` doc comments on each class and public member. A class's `##` comment is its contract: what it does, what a subclass sets and overrides, and what its scene must provide.

## Tests (GUT)

- Tests mirror the source path: `res://player/movement.gd` is tested by `res://tests/player/movement_test.gd`, extending `GutTest`, one `test_<what_holds>` per behaviour, named as a sentence.
- **In scope**: the `RefCounted` brains and core systems (saves, networking, game state, rules), tested through their public interface. **Out of scope**: scene wiring, game feel and visuals, which are judged by running the game; they pass the edit check only by testing nothing.
- The seam's fake is a real stand-in where the engine has one (`OfflineMultiplayerPeer`, a seeded `RandomNumberGenerator`, a stepped clock); a GUT double only at an engine or external boundary with none.
- How to build, step and run them: the `godot` skill's testing doc.
