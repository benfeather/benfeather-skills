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
## godot_dev_editor.replace_instance makes an instanced node in the edited scene instance another
## scene, as the editor's Replace with Branch Scene does. It keeps what the edited scene authored
## that the new scene can take: name, index, owner, groups, the instance root's effective transform,
## property overrides and editable children at paths the new scene also has, children added under
## the instance, node references into the instance from the nodes that stay, NodePaths to, from and
## within the children it moves, rewritten for their new place, and connections. It
## plans and checks everything before changing anything, applies the swap step by step, checking
## each, and only then records it as one undoable action; when a step didn't take it undoes the
## steps that ran and checks the scene is as it was. It returns the replacement's instance id, which
## godot_dev_editor.save_scene takes to save that exact replacement. A failure's hint starts
## "scene_state: <state>." (scene_state.gd).
##
## godot_dev_editor.resource_write sets and saves a resource's properties as the toolkit's
## resource_write does, but answers success only for a write that landed (resource_write.gd);
## godot-dev's mcp call routes resource_write to it.
##
## godot_dev_editor.clear_property clears an Object-typed node property to null, undoably, as the
## inspector's Clear does, where the toolkit's node_set_property refuses null (node_clear.gd);
## godot-dev's mcp call routes a node_set_property of null to it.
##
## godot_dev_editor.reimport reimports sources through their importers once the editor's filesystem
## settles (reimport.gd); godot-dev reimports a changed post-import script's sources with it.

const GodotDevBoundSave := preload("bound_save.gd")
const GodotDevNodeClear := preload("node_clear.gd")
const GodotDevPlan := preload("plan.gd")
const GodotDevReplacePlan := preload("replace_plan.gd")
const GodotDevReimport := preload("reimport.gd")
const GodotDevReplaceSteps := preload("replace_steps.gd")
const GodotDevResourceWrite := preload("resource_write.gd")
const GodotDevSceneStates := preload("scene_state.gd")
const GodotDevToolkitReaders := preload("toolkit_readers.gd")
const GodotDevTransaction := preload("transaction.gd")

## The bundle's version: godot-dev overwrites a project's bundle only when its copy of this script
## has a lower one. Bump it with every change to any script of the bundle: an installed copy with
## another body at the same version reads as newer.
const VERSION := 13
## The toolkit's scripts resource_write reads values, fits them and indexes the file through.
const COERCE := "res://addons/godot_mcp_toolkit/contract/coerce.gd"
const FITTER := "res://addons/godot_mcp_toolkit/contract/declared_type_fitter.gd"
const HELPERS := "res://addons/godot_mcp_toolkit/commands/editor_helpers.gd"


## Registers the extension's commands with the toolkit: replace_instance, save_scene,
## resource_write, clear_property and reimport.
func register(registry: MCPToolkitCommandRegistry, _server: Node) -> void:
	var properties: Dictionary[String, Dictionary] = {
		"scene": {"type": "string", "description": "The edited scene's res:// path."},
		"node_path":
		{"type": "string", "description": "The instanced node, relative to the scene root."},
		"new_scene":
		{"type": "string", "description": "The res:// scene the node instances instead."},
	}
	var replace_about := (
		"Replace the scene an instanced node of the edited scene instances, in place and "
		+ "undoably; save it with godot_dev_editor.save_scene and the replacement id it returns."
	)
	var replace := MCPToolkitExtensionOptions.new(replace_about)
	replace.with_input_schema(
		{"type": "object", "properties": properties, "required": properties.keys()}
	)
	replace.mark_destructive().with_timeout_ms(120_000)
	registry.add("godot_dev_editor.replace_instance", _replace_instance, replace)
	var bound: Dictionary[String, Dictionary] = properties.duplicate()
	bound["replacement"] = {
		"type": "string",
		"description": "The replacement id godot_dev_editor.replace_instance returned."
	}
	var save_about := (
		"Save the edited scene after godot_dev_editor.replace_instance, only while it is that "
		+ "scene and holds that replacement."
	)
	var save := MCPToolkitExtensionOptions.new(save_about)
	save.with_input_schema({"type": "object", "properties": bound, "required": bound.keys()})
	save.with_timeout_ms(120_000)
	registry.add("godot_dev_editor.save_scene", _save_scene, save)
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
	registry.add("godot_dev_editor.reimport", _reimport, GodotDevReimport.options())


# Error codes come from MCPToolkitError.CODES: fail() asserts it, and a failed assert in the editor
# returns no error at all.
func _replace_instance(params: Dictionary) -> Dictionary:
	var plan := GodotDevPlan.new()
	var refusal := GodotDevReplacePlan.validate(params, plan)
	if refusal.is_empty():
		refusal = GodotDevReplacePlan.plan_swap(plan)
	if not refusal.is_empty():
		if plan.fresh != null:
			plan.fresh.free()
		return GodotDevSceneStates.failed(refusal, GodotDevSceneStates.UNCHANGED)
	return _execute(plan, GodotDevReplaceSteps.transaction_of(plan))


## Applies the planned transaction and records it, or undoes the steps that ran and says whether
## that restored the scene.
func _execute(plan: GodotDevPlan, transaction: GodotDevTransaction) -> Dictionary:
	var before := GodotDevReplaceSteps.snapshot(plan)
	var previous := plan.old.scene_file_path
	var problems := transaction.apply()
	if problems.is_empty():
		transaction.register(plan.root, plan.fresh, plan.old)
		var made := {
			"node": plan.path,
			"previous": previous,
			"instance": plan.new_scene,
			"replacement": str(plan.fresh.get_instance_id()),
			"lost": plan.lost,
			"undoable": true,
		}
		return MCPToolkitSuccess.ok(made)
	transaction.compensate()
	var said := "; ".join(PackedStringArray(problems))
	if GodotDevReplaceSteps.snapshot(plan) != before:
		var unknown := (
			"The replacement didn't take (%s), and undoing its steps didn't restore %s; check it "
			+ "in the editor before saving."
		)
		var error := MCPToolkitError.fail(
			"INVALID_STATE", unknown % [said, plan.root.scene_file_path]
		)
		return GodotDevSceneStates.failed(error, GodotDevSceneStates.UNKNOWN)
	plan.fresh.free()
	var undone := (
		"The replacement didn't take (%s), so its steps were undone and the scene is "
		+ "unchanged."
	)
	return GodotDevSceneStates.failed(
		MCPToolkitError.fail("FAILED", undone % said), GodotDevSceneStates.UNCHANGED
	)


## Saves the edited scene, bound to the replacement replace_instance made (bound_save.gd).
func _save_scene(params: Dictionary) -> Dictionary:
	return await GodotDevBoundSave.save_scene(params)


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


## Reimports sources once the editor's filesystem settles (reimport.gd).
func _reimport(params: Dictionary) -> Dictionary:
	return await GodotDevReimport.reimport(params)


## Clears a node property in the edited scene to null (node_clear.gd).
func _clear_property(params: Dictionary) -> Dictionary:
	var root := EditorInterface.get_edited_scene_root()
	return GodotDevNodeClear.clear(root, params, Callable(GodotDevNodeClear, &"record_in_editor"))


# The server forwards only a failure's success, error, code and hint, so a failure's details go in
# its hint: https://github.com/NPGameDev/godot-mcp-server/issues/79, whose fix is
# https://github.com/NPGameDev/godot-mcp-server/pull/80.
func _failed(code: String, message: String, hint: String) -> Dictionary:
	return MCPToolkitError.fail(code, message, hint)
