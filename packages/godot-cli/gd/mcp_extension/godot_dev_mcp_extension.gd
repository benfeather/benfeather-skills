@tool
class_name GodotDevMcpExtension
extends MCPToolkitExtension
## godot-dev's tools for the godot-mcp-toolkit editor bridge. godot-dev copies this folder's scripts
## into a project's addons/godot_dev_mcp/ as one bundle, replacing only a bundle with an older
## VERSION; the toolkit discovers this script by its base class. The helpers beside it have no
## class_name, so the toolkit never takes one for an extension, and nothing of theirs is global.
## Every type name the bundle declares, inner class or preloaded const, starts GodotDev: the
## project's global classes win over both, so a project's own Holder would break a plain one.
##
## godot_dev_editor.resource_write sets and saves a resource's properties as the toolkit's
## resource_write does, but answers success only for a write that landed (resource_write.gd);
## godot-dev's mcp call routes resource_write to it.
##
## godot_dev_editor.clear_property clears an Object-typed node property to null, undoably, as the
## inspector's Clear does, where the toolkit's node_set_property refuses null (node_clear.gd);
## godot-dev's mcp call routes a node_set_property of null to it.
##
## godot_dev_editor.set_property checks each value of a node_set_property, single or batch, for a
## property holding a struct type, then hands the call to the toolkit's own node.set_property: a
## Godot literal string goes on in tagged form, and a value the toolkit would set as a zero is
## refused before any set (node_set.gd). godot-dev's mcp call routes every other node_set_property
## to it.

const GodotDevNodeClear := preload("node_clear.gd")
const GodotDevNodeSet := preload("node_set.gd")
const GodotDevResourceWrite := preload("resource_write.gd")
const GodotDevToolkitReaders := preload("toolkit_readers.gd")

## The bundle's version: godot-dev overwrites a project's bundle only when its copy of this script
## has a lower one. Bump it with every change to any script of the bundle: an installed copy with
## another body at the same version reads as newer.
const VERSION := 15
## The toolkit's scripts resource_write and set_property read values, fit and judge them, and index
## the file through.
const COERCE := "res://addons/godot_mcp_toolkit/contract/coerce.gd"
const FITTER := "res://addons/godot_mcp_toolkit/contract/declared_type_fitter.gd"
const HELPERS := "res://addons/godot_mcp_toolkit/commands/editor_helpers.gd"
const SET_CHECK := "res://addons/godot_mcp_toolkit/contract/property_set_check.gd"

## The registry the extension registered with, whose node.set_property set_property hands on to.
var _registry: MCPToolkitCommandRegistry


## Registers the extension's commands with the toolkit: resource_write, clear_property and
## set_property.
func register(registry: MCPToolkitCommandRegistry, _server: Node) -> void:
	_registry = registry
	var write_about := (
		"Set and save an existing .tres or .res resource's properties, each fitted to the type its "
		+ "property or shader uniform declares, keeping a ShaderMaterial's saved parameters to "
		+ "those it held and those set; fails naming each property the saved file doesn't hold "
		+ "as asked."
	)
	var write := MCPToolkitExtensionOptions.new(write_about)
	var write_properties := {
		"file_path": {"type": "string", "description": "The res:// .tres or .res file."},
		"properties":
		{"type": "object", "description": "Each property's value, keyed by property name."},
		"type":
		{
			"type": "string",
			"description": "The type resource_write was given; an existing file keeps its own."
		},
	}
	write.with_input_schema(
		{"type": "object", "properties": write_properties, "required": ["file_path", "properties"]}
	)
	write.mark_destructive().with_timeout_ms(120_000)
	registry.add("godot_dev_editor.resource_write", _resource_write, write)
	var clear_about := (
		"Clear an Object-typed property of a node in the edited scene to null, undoably, as the "
		+ "inspector's Clear does; save the scene afterwards."
	)
	var clear := MCPToolkitExtensionOptions.new(clear_about)
	var clear_properties := {
		"node_path": {"type": "string", "description": "The node, relative to the scene root."},
		"property": {"type": "string", "description": "The Object-typed property to clear."},
	}
	clear.with_input_schema(
		{"type": "object", "properties": clear_properties, "required": clear_properties.keys()}
	)
	registry.add("godot_dev_editor.clear_property", _clear_property, clear)
	var set_about := (
		"node_set_property, single or batch, with each value for a property holding a struct type "
		+ "checked first: a Godot literal string is read as one, and a value that would be set as "
		+ "a zero is refused with SET_FAILED before any set."
	)
	var setter := MCPToolkitExtensionOptions.new(set_about)
	var set_properties := {
		"node_path": {"type": "string", "description": "The node, as node_set_property takes it."},
		"property":
		{"type": "string", "description": "The property, as node_set_property takes it."},
		"value": {"description": "The value, as node_set_property takes it."},
		"make_unique": {"type": "boolean", "description": "As node_set_property takes it."},
		"batch":
		{
			"type": "array",
			"description":
			"Entries of node_path, property and value, as node_set_property takes them."
		},
	}
	setter.with_input_schema({"type": "object", "properties": set_properties})
	registry.add("godot_dev_editor.set_property", _set_property, setter)


## Writes a resource's properties (resource_write.gd) and has the editor's file index pick it up.
func _resource_write(params: Dictionary) -> Dictionary:
	var coerce := load(COERCE)
	var readers := (
		GodotDevToolkitReaders
		. new(
			Callable(coerce, &"coerce_value"),
			Callable(coerce, &"check_resource_paths"),
			Callable(load(FITTER), &"fit"),
		)
	)
	var written := GodotDevResourceWrite.write(params, readers)
	if not written["ok"]:
		return _failed(written["code"], written["message"], written["hint"])
	var data: Dictionary = written["data"]
	var indexed: Dictionary = await load(HELPERS).ensure_file_indexed(data["path"])
	data["indexed"] = indexed["indexed"]
	return MCPToolkitSuccess.ok(data)


## Clears a node property in the edited scene to null (node_clear.gd).
func _clear_property(params: Dictionary) -> Dictionary:
	var root := EditorInterface.get_edited_scene_root()
	return GodotDevNodeClear.clear(root, params, Callable(GodotDevNodeClear, &"record_in_editor"))


## Checks node_set_property's values (node_set.gd), then hands the call to the toolkit's own.
func _set_property(params: Dictionary) -> Dictionary:
	var coerce := load(COERCE)
	var readers := (
		GodotDevNodeSet
		. GodotDevSetReaders
		. new(
			Callable(coerce, &"coerce_value"),
			Callable(coerce, &"serialize_value"),
			Callable(load(SET_CHECK), &"describe_set_drop"),
			Callable(load(HELPERS), &"normalize_editor_path"),
		)
	)
	var root := EditorInterface.get_edited_scene_root()
	var checked := GodotDevNodeSet.checked(root, params, readers)
	if checked.has("error"):
		return _failed("SET_FAILED", checked["error"], "")
	return await _registry.call_command("node.set_property", checked["params"])


# Error codes come from MCPToolkitError.CODES: fail() asserts it, and a failed assert in the editor
# returns no error at all.
# The server forwards only a failure's success, error, code and hint, so a failure's details go in
# its hint: https://github.com/NPGameDev/godot-mcp-server/issues/79, whose fix is
# https://github.com/NPGameDev/godot-mcp-server/pull/80.
func _failed(code: String, message: String, hint: String) -> Dictionary:
	return MCPToolkitError.fail(code, message, hint)
