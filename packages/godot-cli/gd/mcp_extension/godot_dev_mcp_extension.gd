@tool
class_name GodotDevMcpExtension
extends MCPToolkitExtension
## godot-dev's tools for the godot-mcp-toolkit editor bridge. godot-dev copies this folder's scripts
## into a project's addons/godot_dev_mcp/ as one bundle, replacing only a bundle with an older
## VERSION; the toolkit discovers this script by its base class. The helpers beside it have no
## class_name, so the toolkit never takes one for an extension, and nothing of theirs is global.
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

const BoundSave := preload("bound_save.gd")
const Plan := preload("plan.gd")
const ReplacePlan := preload("replace_plan.gd")
const ReplaceSteps := preload("replace_steps.gd")
const SceneStates := preload("scene_state.gd")
const Transaction := preload("transaction.gd")

## The bundle's version: godot-dev overwrites a project's bundle only when its copy of this script
## has a lower one. Bump it with every change to any script of the bundle: an installed copy with
## another body at the same version reads as newer.
const VERSION := 8


## Registers the extension's commands with the toolkit: replace_instance and save_scene.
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


# Error codes come from MCPToolkitError.CODES: fail() asserts it, and a failed assert in the editor
# returns no error at all.
func _replace_instance(params: Dictionary) -> Dictionary:
	var plan := Plan.new()
	var refusal := ReplacePlan.validate(params, plan)
	if refusal.is_empty():
		refusal = ReplacePlan.plan_swap(plan)
	if not refusal.is_empty():
		if plan.fresh != null:
			plan.fresh.free()
		return SceneStates.failed(refusal, SceneStates.UNCHANGED)
	return _execute(plan, ReplaceSteps.transaction_of(plan))


## Applies the planned transaction and records it, or undoes the steps that ran and says whether
## that restored the scene.
func _execute(plan: Plan, transaction: Transaction) -> Dictionary:
	var before := ReplaceSteps.snapshot(plan)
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
	if ReplaceSteps.snapshot(plan) != before:
		var unknown := (
			"The replacement didn't take (%s), and undoing its steps didn't restore %s; check it "
			+ "in the editor before saving."
		)
		var error := MCPToolkitError.fail(
			"INVALID_STATE", unknown % [said, plan.root.scene_file_path]
		)
		return SceneStates.failed(error, SceneStates.UNKNOWN)
	plan.fresh.free()
	var undone := (
		"The replacement didn't take (%s), so its steps were undone and the scene is "
		+ "unchanged."
	)
	return SceneStates.failed(MCPToolkitError.fail("FAILED", undone % said), SceneStates.UNCHANGED)


## Saves the edited scene, bound to the replacement replace_instance made (bound_save.gd).
func _save_scene(params: Dictionary) -> Dictionary:
	return await BoundSave.save_scene(params)
