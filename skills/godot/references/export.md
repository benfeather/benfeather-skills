# Export

Building the game from the command line.

## Builds

- **Export with `godot-dev export`** (`--presets "Linux"`, `--release`): it builds the committed HEAD to `build/` from a scratch worktree, beside an open editor. It needs export templates matching the editor's exact version and a preset in `export_presets.cfg`, named by its `name=` exactly. Debug keeps the debug features (asserts, debug commands), while release strips them.

- **A successful export doesn't prove the build works.** Export can exit 0 despite GDScript errors (4.7). Run `godot-dev check types` before exporting, then launch the built binary and check its log.
- **Feature tags** (`OS.has_feature(&"steam")`, custom tags in the preset) switch behaviour per build without code branches on platform names.
- **Filters**: check the preset's include and exclude filters for non-resource files the game reads (JSON, CSV). An export leaves them out unless the filters list them.
- **Packs**: `--export-pack` writes data only, and `--export-patch <preset> <path> --patches a.pck,b.pck` writes only what changed since those packs. A patch pack overrides or adds files, and `ProjectSettings.load_resource_pack()` mounts DLC and patches at runtime. Measure a patch's real download size, since archive order and compression can turn a small edit into a large download.
- **Encryption** of the PCK needs custom templates built with the same key. It slows extraction down; it doesn't keep secrets.
- **Web**: builds with threads need cross-origin isolation headers on the host. Use a single-threaded build where the host can't send them.

## Steam

- GodotSteam is a third-party add-on and a separate build. Check its version against the engine.
- Ship through a test branch: upload the build, test the actual candidate on each advertised platform, then promote it. The default branch can't be promoted with `SetLive`.
- Keep build credentials out of the repository, the command line and CI logs.
- Store rules (timing, fees, AI-content disclosure) change, so read Steamworks' current documentation at release time.
