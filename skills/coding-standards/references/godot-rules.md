# GDScript

Godot 4, statically typed, with every warning an error and the official style guide's mechanics held by the formatter and linter ([godot-setup.md](godot-setup.md)). These are the calls they cannot make. Architecture, lifetimes, engine traps and running tests are the `godot` skill's, and frame budgets and the engine's levers its `references/performance.md`.

## Typing

- `:=` only where the right-hand side states the type (`Vector3.ZERO`, `Foo.new()`); otherwise annotate.
- Collections are typed: `Array[Enemy]`, `Dictionary[StringName, int]`.
- The typed math helpers (`absf`, `clampi`, `maxf`, `mini`) over `abs`, `clamp`, `max` and `min`, which return `Variant`.
- Ids and dictionary keys are `StringName` (`&"jump"`).
- Cast with `as` only where the type is guaranteed; otherwise branch with `if node is Enemy:`.

## Naming and layout

- A reusable script has a `class_name`, and its file is that name in snake_case. A script used only by its own scene may stay unnamed.
- Booleans start with `is_`, `can_` or `has_`. Enum types are singular, with unprefixed members.
- A variable used by one method is a local.
- A class other scripts use lives in its own file, where a search by file name finds it.

## Comments

A class's `##` doc comment is its contract: what it does, what a subclass sets and overrides, and what its scene must provide.

## Tests (GUT)

- Tests mirror the source path: `res://player/movement.gd` is tested by `res://tests/player/movement_test.gd`, one `test_<what_holds>` per behaviour, named as a sentence.
- **In scope**: the `RefCounted` brains and core systems (saves, networking, game state, rules), tested through their public interface. **Out of scope**: scene wiring, game feel and visuals, which are judged by running the game; they pass the edit check only by testing nothing.
- The seam's fake is a real stand-in where the engine has one (`OfflineMultiplayerPeer`, a seeded `RandomNumberGenerator`, a stepped clock); a GUT double only at an engine or external boundary with none.
