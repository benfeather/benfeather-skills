# Godot repo setup

The default toolchain for a new Godot repo, and the target when changing an existing one's tooling. Each value is a starting point the project tunes in its own config, which wins.

**Engine**: the current stable Godot 4, pinned in `project.godot`. Add-ons are vendored, pinned and trimmed to what is used.

**Warnings**: `debug/gdscript/warnings/untyped_declaration` set to Error in `project.godot`; the gate is `godot-dev check types`, or the project's own wrapper around the same idea.

**Formatter**: GDQuest's `gdscript-formatter`, set as `format.gdscript` in `godot-dev.json` (godot-dev defaults to `gdformat`), configured in `.editorconfig`:

```ini
[*.gd]
indent_style = tab
indent_size = 4
max_line_length = 100
gdscript_formatter_quote_style = double

[addons/**]
gdscript_formatter_exclude = true
```

**Linter**: `gdlint` from gdtoolkit, with only the deviations from its defaults in `gdlintrc`: `function-name` and `function-variable-name` as `_?[a-z][a-z0-9]*(_[a-z0-9]+)*`, `tab-characters: 4`, `max-line-length: 101` (the formatter can write one column past 100, and joins a wrapped signature of 5 or fewer parameters past the limit; shorten the signature rather than raising the limit), `max-file-lines: 300`, `max-public-methods: 20`, and `excluded_directories` covering `.godot` and `addons`.

**Tests**: GUT vendored in `addons/gut`, at the release matching the engine, with tests in `tests/` mirroring the source tree, run by `godot-dev test`.

**Editor bridge**: godot_mcp_toolkit vendored in `addons/godot_mcp_toolkit` and enabled in `project.godot`, with the `.mcp.json` its dock writes committed at the root, its bridge version pinned to the add-on's. Every agent drives the editor through it (the `godot` skill's editing doc).

**Git**: commit `.uid` sidecars; ignore `.godot/`.
