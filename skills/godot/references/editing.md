# Editing scenes, resources and settings

`.gd` files are plain text, so edit them directly. A `.tscn`, `.tres` or `project.godot` changes one of three ways, chosen by who owns the file:

| Way                                       | Use when                                                                                                                                                                                                                          |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **The editor, through godot_mcp_toolkit** | an editor is open on this checkout, since it owns the files. Also for structural changes, such as adding, instancing or reparenting nodes, or building resources with sub-resources, where you want the editor to serialise them. |
| **A text edit**                           | no editor is open, and the change is a value, a path or one `shader_parameter/` line. Also for undoing an editor side effect.                                                                                                     |
| **A headless build script**               | the scene is generated, or the change is a batch. The script builds the tree and saves it with `ResourceSaver.save`, and rerunning it gives the same file.                                                                        |

After any change, load the result (`godot-cli scene inspect <scene>`) and keep `git diff` to the change you meant.

## The toolkit

godot_mcp_toolkit is an editor add-on, reached through the bridge the project's `.mcp.json` runs; `godot-cli doctor` reports whether it answers. Setting the toolkit up in a project: `coding-standards`, Godot setup.

- **Discover the tools at runtime** (`discover_tools`). Groups can be disabled and extensions register more, so check rather than assume.
- **Read narrowly**: `scene_get_tree`, `node_get_property` and paginated `scene_query`. When unsure of a property's name, use `classdb_get_info`.
- **A scene has three states**: the file, the scene open in the editor, and the saved result. Open it, edit the live tree, then `editor_save_scene`. Save before switching scenes or starting the game. A save also writes each resource the editor holds as edited, and a newer editor resaves files in its own format: check `git diff` (`godot-cli mcp call` lists them as `also changed`) and restore the ones the change doesn't need. After writing a file outside the editor, call `editor_refresh`.
- **Batch independent changes**, and order dependent ones parent before child. Read each result for partial failures.
- **The editor and the running game are separate contexts.** Use `game_start` and `game_stop`, the `runtime_*` tools, `input_simulate` and `runtime_screenshot` for the game. The world keeps moving while you wait.
- **Failures come in kinds**: editor not running, missing path, a conflict, a compile error, an unsupported version. Read the response's hint and check the actual state before retrying.
- **A scene too large for software drawing** (a big terrain, thousands of nodes): on Linux a worktree's editor draws in software, which can take all the machine's memory. Start it with `godot-cli editor start --render gpu`, and run `editor stop` as soon as the work is done: until then it holds a GPU slot, and every `--timed` run on the machine is refused.
- **Several checkouts**: each worktree runs its own editor; two on one directory isn't supported. Copies with the same `config/name` share `user://logs/godot.log`, so read the console with `source: "buffer"` (4.5+).

## Text format

- **Layout**: `format=3`, with sections in order: header, `ext_resource`, `sub_resource`, `node`, `connection`. Exactly one node has no `parent`. Its children use `parent="."`, and deeper nodes use the path from the root.
- **IDs**: an `ext_resource` has `type`, `path`, `uid` and a file-local `id`, referenced as `ExtResource("id")`. A `sub_resource` has its own local `id`, referenced as `SubResource("id")`, and is declared before anything that uses it. A `uid://` is global, while both kinds of `id` are local to the file.
- **Defaults are omitted.** A property that is absent has the engine's default value.
- **Instances and inherited scenes** store only their overrides. Renaming a node breaks NodePaths in animation tracks, connections and exported properties, so search for the old name.
- **4.6+**: `load_steps` is no longer written, so don't add it. Nodes carry a serialised `unique_id`, which is unrelated to `%Name`. Resaving a 4.5 file gives a large diff, which is expected.
- **Comments** are dropped on the next editor save.

## Scenes built by a script

A node added by a script is saved only if its `owner` is the scene root, and that holds for every descendant too, not just the direct children. `@tool` scripts run inside the editor, and what they do is saved with the scene.

## Project settings

`project.godot` is text. Change it with the editor closed, or through `project_set_setting`. `override.cfg` beside it overrides settings on this machine only, so it stays uncommitted.

## Traps

- **Pinned shader defaults**: saving a ShaderMaterial from the editor writes every uniform's current default into the `.tres` (60 to 110 lines). After that, changing the shader's defaults no longer reaches it. `godot-cli mcp call` drops the pins its save adds; otherwise edit the single `shader_parameter/` line as text with the editor closed.
- **Toolkit 1.1.x**:
  - `resource_write` that changes a script drops properties and saves an Object as a String.
  - `resource_write` on `shader_parameter/x` can save the wrong value when the toolkit's own tool runs it. `godot-cli mcp call resource_write` fits each value to its declared type and checks the saved file, so use that.
  - `node_set_property` with a Godot literal string for a struct (`"Vector3(1, 2, 3)"`) on a sub-resource path (`shape:size`) stores a zero and reports SET_FAILED, or success in a batch. `godot-cli mcp call` reads the literal or refuses it before any set, so use that, or the tagged form (`{"type": "Vector3", …}`).
  - `scene_create_node` runs `class_name` scripts live and saves stray `metadata/` lines.
  - `node_call_method` doesn't run `@tool` builders.
  - `script_check` reports false errors after a rescan; confirm with `godot-cli check types`.
- **Unique names** (`%Name`) are scoped to the scene that owns the node, not the whole tree.
