@tool
class_name GodotDevMcpExtension
extends MCPToolkitExtension
## godot-dev's tools for the godot-mcp-toolkit editor bridge. godot-dev copies this file into a
## project as addons/godot_dev_mcp/godot_dev_mcp_extension.gd, replacing only a copy with an older
## VERSION; the toolkit discovers it by its base class.
##
## godot_dev_editor.replace_instance makes an instanced node in the edited scene instance another
## scene, as the editor's Replace with Branch Scene does. It keeps what the edited scene authored
## that the new scene can take: name, index, owner, groups, the instance root's effective transform,
## property overrides and editable children at paths the new scene also has, children added under
## the instance, node references into the instance from the nodes that stay, and connections. It
## plans and checks everything before changing anything, applies the swap step by step, checking
## each, and only then records it as one undoable action; when a step didn't take it undoes the
## steps that ran and checks the scene is as it was. It returns the replacement's instance id, which
## godot_dev_editor.save_scene takes to save that exact replacement. A failure's hint starts
## "scene_state: <state>.", the state unchanged, replaced_unsaved or unknown: the toolkit passes on
## only a failure's success, error, code and hint.

## This file's version: godot-dev overwrites a project's copy only when that copy's is lower. Bump
## it with every change: an installed copy with another body at the same version reads as newer.
const VERSION := 6

## The scene state of a failure that left the scene as it was.
const UNCHANGED := "unchanged"
## The scene state of a failed save that left the replacement in the editor and the file as it was.
const REPLACED_UNSAVED := "replaced_unsaved"
## The scene state of a failure whose effect on the scene the extension couldn't confirm.
const UNKNOWN := "unknown"

## Object's CONNECT_INHERITED (Godot 4.6: object.h), which the editor sets on a connection an
## instance brings and scripts can't name; SceneState stores the flags without it.
const _CONNECT_INHERITED := 32

## The properties that place a node, by the class that has them, in the order they're set.
const _PLACE: Dictionary[StringName, Array] = {
	&"Node3D": [&"transform"],
	&"Node2D": [&"position", &"rotation", &"scale", &"skew"],
	&"Control":
	[
		&"anchor_left",
		&"anchor_top",
		&"anchor_right",
		&"anchor_bottom",
		&"offset_left",
		&"offset_top",
		&"offset_right",
		&"offset_bottom",
		&"rotation",
		&"scale",
		&"pivot_offset",
	],
}


## One replacement as it is planned: the nodes it swaps, what moves, and what it couldn't keep.
class Plan:
	## The edited scene's root.
	var root: Node
	## The instanced node being replaced.
	var old: Node
	## The new scene's instance, which takes the old node's place.
	var fresh: Node
	## The old node's parent, index and owner, which the fresh instance takes.
	var parent: Node
	var index: int
	var owner: Node
	## The instance's path from the scene root.
	var path: String
	## The new scene's path, as the call named it.
	var new_scene: String
	## The topmost nodes the edited scene added under the instance, and their paths from the root.
	var added_paths: Array[String] = []
	## The added children, each moved under the fresh instance.
	var moves: Array[Move] = []
	## The instance's own nodes the scene opens as editable children, by path from the instance.
	var editable: Array[NodePath] = []
	## The node references to set once the swap is made.
	var refs: Array[Ref] = []
	## The connections to move from the old nodes to the new.
	var links: Array[Link] = []
	## What the replacement can't keep, one readable line each.
	var lost: Array[String] = []


## One added child: where it moves, and the owner of each node in its subtree before and after; an
## owner after is null where the new scene has no node to take that owner's place.
class Move:
	var node: Node
	var name: StringName
	var from: Node
	var to: Node
	var index: int
	var owned: Array[Node] = []
	var owners_before: Array[Node] = []
	var owners_after: Array[Node] = []
	## The subtree's nodes the scene opens as editable children.
	var editable: Array[Node] = []


## A node reference the edited scene stores, resolved in the final tree: a Node, or a typed array of
## them with its null slots kept.
class Ref:
	var target: Node
	var property: StringName
	var value: Variant
	var previous: Variant


## One connection the edited scene authored with an end among the instance's own nodes: the one made
## between the old nodes, if any, and the one to make between the nodes it joins after, if it can.
class Link:
	## The signal and the method it calls, as the scene stores them.
	var signal_name: StringName
	var method: StringName
	## The bound arguments, the unbound count and the flags the scene stores.
	var binds: Array
	var unbinds: int
	var flags: int
	## The connection as lost names it.
	var label: String
	## The source the old connection leaves from, and its callable; null when it isn't made.
	var source_before: Node
	var before: Callable
	## The ends after the replacement, and the callable to connect; source null when it can't be
	## made.
	var source: Node
	var target: Node
	var callable: Callable


## A property of a node that stores references to nodes, at the node's path from the root before the
## replacement.
class Holder:
	var node: Node
	var path: String
	var info: PropertyInfo

	static func of(node: Node, path: String, info: PropertyInfo) -> Holder:
		var holder := Holder.new()
		holder.node = node
		holder.path = path
		holder.info = info
		return holder

	## The property as lost names it.
	func label() -> String:
		return "%s:%s" % [path, info.name]


## A property as the node's property list describes it.
class PropertyInfo:
	var name: StringName
	var type: int
	var hint: int
	var hint_string: String

	static func of(info: Dictionary) -> PropertyInfo:
		var property := PropertyInfo.new()
		property.name = StringName(str(info.get("name", "")))
		property.type = int(info.get("type", TYPE_NIL))
		property.hint = int(info.get("hint", PROPERTY_HINT_NONE))
		property.hint_string = str(info.get("hint_string", ""))
		return property


## One call a step makes, forward or back.
class Op:
	var target: Object
	var method: StringName
	var args: Array
	var step: int


## The replacement as ordered steps, each with the calls that make it, the calls that undo it, and a
## check of what didn't take. It applies the steps itself, so the editor's history records only a
## replacement that took, and a failed one undoes only the steps that ran. Undo calls run in the
## order they're added, so a step's undo can rely on the undo of the steps before it.
class Transaction:
	var _do: Array[Op] = []
	var _undo: Array[Op] = []
	var _checks: Array[Callable] = []
	var _ran := 0

	## Starts a step, whose check returns what of it didn't take.
	func step(check: Callable) -> void:
		_checks.append(check)

	## Adds a call that makes the current step.
	func forward(target: Object, method: StringName, args: Array = []) -> void:
		_do.append(_op(target, method, args))

	## Adds a call that undoes the current step.
	func back(target: Object, method: StringName, args: Array = []) -> void:
		_undo.append(_op(target, method, args))

	## Runs the steps in order and returns the problems of the first that didn't take, after which
	## it stops.
	func apply() -> Array[String]:
		for index: int in _checks.size():
			for op: Op in _do:
				if op.step == index:
					op.target.callv(op.method, op.args)
			_ran = index + 1
			var problems: Array[String] = _checks[index].call()
			if not problems.is_empty():
				return problems
		return []

	## Undoes the steps that ran.
	func compensate() -> void:
		for op: Op in _undo:
			if op.step < _ran:
				op.target.callv(op.method, op.args)
		_ran = 0

	## Records the applied steps in the context's history as one action, without running them again;
	## the made and replaced objects live as long as the action can bring them back.
	func register(context: Object, made: Object, replaced: Object) -> void:
		var history := EditorInterface.get_editor_undo_redo()
		history.create_action("Replace Instance", UndoRedo.MERGE_DISABLE, context)
		for op: Op in _do:
			history.callv(&"add_do_method", [op.target, op.method] + op.args)
		for op: Op in _undo:
			history.callv(&"add_undo_method", [op.target, op.method] + op.args)
		history.add_do_reference(made)
		history.add_undo_reference(replaced)
		history.commit_action(false)

	func _op(target: Object, method: StringName, args: Array) -> Op:
		assert(not _checks.is_empty(), "A call belongs to a step: call step() first.")
		var op := Op.new()
		op.target = target
		op.method = method
		op.args = args
		op.step = _checks.size() - 1
		return op


## Registers the extension's commands with the toolkit: replace_instance and save_scene.
func register(registry: MCPToolkitCommandRegistry, _server: Node) -> void:
	var properties: Dictionary[String, Dictionary] = {
		"scene": {"type": "string", "description": "The edited scene's res:// path."},
		"node_path":
		{"type": "string", "description": "The instanced node, relative to the scene root."},
		"new_scene":
		{"type": "string", "description": "The res:// scene the node instances instead."},
	}
	var replace := (
		MCPToolkitExtensionOptions.new(
			(
				"Replace the scene an instanced node of the edited scene instances, in place "
				+ "and undoably; save it with godot_dev_editor.save_scene and the replacement id "
				+ "it returns."
			),
		)
	)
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
	var save := (
		MCPToolkitExtensionOptions.new(
			(
				"Save the edited scene after godot_dev_editor.replace_instance, only while it "
				+ "is that scene and holds that replacement."
			),
		)
	)
	save.with_input_schema({"type": "object", "properties": bound, "required": bound.keys()})
	save.with_timeout_ms(120_000)
	registry.add("godot_dev_editor.save_scene", _save_scene, save)


# Error codes come from MCPToolkitError.CODES: fail() asserts it, and a failed assert in the editor
# returns no error at all.
func _replace_instance(params: Dictionary) -> Dictionary:
	var plan := Plan.new()
	var refusal := _validate(params, plan)
	if refusal.is_empty():
		refusal = _plan(plan)
	if not refusal.is_empty():
		if plan.fresh != null:
			plan.fresh.free()
		return _failed(refusal, UNCHANGED)
	return _execute(plan, _transaction(plan))


## Applies the planned transaction and records it, or undoes the steps that ran and says whether
## that restored the scene.
func _execute(plan: Plan, transaction: Transaction) -> Dictionary:
	var before := _snapshot(plan)
	var previous := plan.old.scene_file_path
	var problems := transaction.apply()
	if problems.is_empty():
		transaction.register(plan.root, plan.fresh, plan.old)
		return (
			MCPToolkitSuccess.ok(
				{
					"node": plan.path,
					"previous": previous,
					"instance": plan.new_scene,
					"replacement": str(plan.fresh.get_instance_id()),
					"lost": plan.lost,
					"undoable": true,
				}
			)
		)
	transaction.compensate()
	var said := "; ".join(PackedStringArray(problems))
	if _snapshot(plan) != before:
		return _failed(
			(
				MCPToolkitError.fail(
					"INVALID_STATE",
					(
						(
							"The replacement didn't take (%s), and undoing its steps didn't "
							+ "restore %s; check it in the editor before saving."
						)
						% [said, plan.root.scene_file_path]
					)
				)
			),
			UNKNOWN
		)
	plan.fresh.free()
	return _failed(
		(
			MCPToolkitError.fail(
				"FAILED",
				(
					(
						"The replacement didn't take (%s), so its steps were undone and the "
						+ "scene is unchanged."
					)
					% said
				)
			)
		),
		UNCHANGED
	)


## Saves the edited scene once the filesystem is idle and the dispatch frame is left, refusing
## unless it is still the scene named and holds the exact replacement, then checks the file on disk
## took it.
func _save_scene(params: Dictionary) -> Dictionary:
	var scene := str(params.get("scene", ""))
	var refusal := _save_guard(params)
	if not refusal.is_empty():
		return _failed(refusal, UNKNOWN)
	var before := FileAccess.get_md5(scene)
	if not await MCPToolkitSafeSceneOps.wait_for_scan_idle():
		return _unsaved(params, before, "the filesystem is still scanning")
	await (Engine.get_main_loop() as SceneTree).process_frame
	refusal = _save_guard(params)
	if not refusal.is_empty():
		return _failed(refusal, UNKNOWN)
	# The toolkit's save guards the save's re-entrant main-loop pump. It yields one more frame
	# first, a gap the check of the written file below covers.
	var saved := await MCPToolkitSafeSceneOps.save_scene()
	var problem := (
		_save_problem(params, before)
		if bool(saved.get("success", false))
		else str(saved.get("error", "the save failed"))
	)
	if not problem.is_empty():
		return _unsaved(params, before, problem)
	return MCPToolkitSuccess.ok({"saved": scene})


## The refusal of a save whose scene isn't the edited one or doesn't hold the replacement, or {}.
func _save_guard(params: Dictionary) -> Dictionary:
	var scene := str(params.get("scene", ""))
	var root := EditorInterface.get_edited_scene_root()
	if root == null or _canonical(root.scene_file_path) != _canonical(scene):
		return MCPToolkitError.fail(
			"NO_SCENE", "%s is no longer the edited scene; not saved." % scene
		)
	var node_path := str(params.get("node_path", ""))
	var node := root.get_node_or_null(NodePath(node_path))
	var replacement := str(params.get("replacement", "")).to_int()
	var new_scene := _canonical(str(params.get("new_scene", "")))
	if (
		node == null
		or node.get_instance_id() != replacement
		or _canonical(node.scene_file_path) != new_scene
	):
		return (
			MCPToolkitError.fail(
				"INVALID_STATE",
				(
					(
						"%s's %s is no longer the replacement replace_instance made; it was "
						+ "undone or changed. Not saved."
					)
					% [scene, node_path]
				)
			)
		)
	return {}


## What the written file lacks: changed from the md5 it had before the save, still holding the
## replacement in the editor, and instancing the new scene at the node's path; "" when it has all of
## it. Godot 4.6's save_scene can return OK after a failed write.
func _save_problem(params: Dictionary, before: String) -> String:
	var scene := str(params.get("scene", ""))
	if FileAccess.get_md5(scene) == before:
		return "the file wasn't written"
	if not _save_guard(params).is_empty():
		return "the replacement left the scene during the save"
	if _is_unsaved(scene):
		return "the scene still has unsaved changes"
	var packed := (
		ResourceLoader.load(scene, "PackedScene", ResourceLoader.CACHE_MODE_IGNORE) as PackedScene
	)
	if packed == null:
		return "the written file doesn't load"
	var state := packed.get_state()
	# The guard held, so the node is there; its canonical path matches the file's however it was
	# named.
	var root := EditorInterface.get_edited_scene_root()
	var node_path := str(
		root.get_path_to(root.get_node(NodePath(str(params.get("node_path", "")))))
	)
	for index: int in state.get_node_count():
		if _from_root(state.get_node_path(index)) == node_path:
			var instance := state.get_node_instance(index)
			if (
				instance != null
				and (
					_canonical(instance.resource_path)
					== _canonical(str(params.get("new_scene", "")))
				)
			):
				return ""
	return "the written file doesn't instance the new scene at %s" % node_path


## A failed save's error, its scene_state replaced_unsaved only when the editor still holds the
## replacement and the file is as it was.
func _unsaved(params: Dictionary, before: String, problem: String) -> Dictionary:
	var scene := str(params.get("scene", ""))
	var error := MCPToolkitError.fail("SAVE_FAILED", "Saving %s failed: %s." % [scene, problem])
	var is_confirmed := _save_guard(params).is_empty() and FileAccess.get_md5(scene) == before
	return _failed(error, REPLACED_UNSAVED if is_confirmed else UNKNOWN)


## The error with its scene state leading its hint.
func _failed(error: Dictionary, scene_state: String) -> Dictionary:
	error["hint"] = ("scene_state: %s. %s" % [scene_state, error.get("hint", "")]).strip_edges()
	return error


## Fills the plan's root, old node and fresh instance, or returns the error that stops the call
## before anything in the scene changes.
func _validate(params: Dictionary, plan: Plan) -> Dictionary:
	var scene := str(params.get("scene", ""))
	plan.new_scene = str(params.get("new_scene", ""))
	plan.root = EditorInterface.get_edited_scene_root()
	if plan.root == null or _canonical(plan.root.scene_file_path) != _canonical(scene):
		return MCPToolkitError.fail(
			"NO_SCENE", "%s is not the edited scene; open it first." % scene
		)
	if _is_unsaved(scene):
		return MCPToolkitError.fail(
			"INVALID_STATE", "%s has unsaved changes; save or revert them first." % scene
		)
	var wanted := str(params.get("node_path", ""))
	plan.old = plan.root.get_node_or_null(NodePath(wanted))
	if plan.old == null:
		return MCPToolkitError.fail("NOT_FOUND", "The scene has no node %s." % wanted)
	if plan.old == plan.root or plan.old.scene_file_path.is_empty():
		return MCPToolkitError.fail(
			"INVALID_PARAMS", "%s is not an instanced node below the root." % wanted
		)
	if plan.old.owner != plan.root:
		return MCPToolkitError.fail(
			"INVALID_PARAMS",
			(
				"%s belongs to another instance, not the edited scene; replace it in its own scene."
				% wanted
			)
		)
	var target := _canonical(plan.new_scene)
	if target == _canonical(plan.old.scene_file_path):
		return MCPToolkitError.fail(
			"INVALID_PARAMS", "%s already instances %s." % [wanted, plan.new_scene]
		)
	if target == _canonical(scene) or _depends_on(target, _canonical(scene), {}):
		return MCPToolkitError.fail(
			"INVALID_PARAMS",
			(
				"%s is or depends on %s, so instancing it there would make a cycle."
				% [plan.new_scene, scene]
			)
		)
	plan.path = str(plan.root.get_path_to(plan.old))
	plan.parent = plan.old.get_parent()
	plan.index = plan.old.get_index()
	plan.owner = plan.old.owner
	var packed := ResourceLoader.load(plan.new_scene) as PackedScene
	if packed == null:
		return MCPToolkitError.fail("LOAD_FAILED", "%s is not a scene." % plan.new_scene)
	plan.fresh = packed.instantiate(PackedScene.GEN_EDIT_STATE_INSTANCE)
	if plan.fresh == null:
		return MCPToolkitError.fail(
			"FAILED", "%s could not be instantiated; the scene is unchanged." % plan.new_scene
		)
	plan.fresh.name = plan.old.name
	return {}


## Whether a resource, by canonical path, depends on the scene, directly or through its
## dependencies'.
func _depends_on(path: String, scene: String, seen: Dictionary[String, bool]) -> bool:
	for entry: String in ResourceLoader.get_dependencies(path):
		var dependency := _dependency_path(entry)
		if dependency == scene:
			return true
		if not seen.has(dependency):
			seen[dependency] = true
			if _depends_on(dependency, scene, seen):
				return true
	return false


## The canonical path Godot loads a dependency entry from: "uid::type::path" loads by its UID when
## the UID is known, and falls back to the path; a bare entry is a path.
func _dependency_path(entry: String) -> String:
	var parts: Array[String] = []
	parts.assign(entry.split("::"))
	var uid_path := _uid_path(parts[0])
	return uid_path if not uid_path.is_empty() else _canonical(parts[parts.size() - 1])


## A path as res:// with no "." or ".." segments, a known uid:// as the path it names.
func _canonical(path: String) -> String:
	var uid_path := _uid_path(path)
	return (
		uid_path if not uid_path.is_empty() else ProjectSettings.localize_path(path).simplify_path()
	)


## The canonical path a uid:// names, or "" for anything else and an unknown UID.
func _uid_path(text: String) -> String:
	if not text.begins_with("uid://"):
		return ""
	var id := ResourceUID.text_to_id(text)
	if id == ResourceUID.INVALID_ID or not ResourceUID.has_id(id):
		return ""
	return ProjectSettings.localize_path(ResourceUID.get_id_path(id)).simplify_path()


## Whether the scene has unsaved changes. Godot below 4.7 binds no query, so there it reads as
## saved.
func _is_unsaved(scene: String) -> bool:
	if not EditorInterface.has_method(&"get_unsaved_scenes"):
		return false
	var unsaved: PackedStringArray = EditorInterface.call(&"get_unsaved_scenes")
	return scene in unsaved


## Plans everything the swap keeps, or returns the error that refuses it with the scene unchanged.
func _plan(plan: Plan) -> Dictionary:
	# The scene as saved holds only what it authored; packing the edited root instead would take in
	# runtime state, such as what a @tool script's _ready sets. The scene has no unsaved changes, so
	# the file is current.
	var packed := (
		ResourceLoader.load(
			plan.root.scene_file_path, "PackedScene", ResourceLoader.CACHE_MODE_IGNORE
		)
		as PackedScene
	)
	if packed == null:
		return MCPToolkitError.fail(
			"LOAD_FAILED",
			(
				"%s could not be loaded to read its overrides; the scene is unchanged."
				% plan.root.scene_file_path
			)
		)
	var state := packed.get_state()
	var added: Array[Node] = []
	for node: Node in _subtree(plan.old):
		var parent := node.get_parent()
		if (
			node != plan.old
			and node.owner == plan.root
			and (parent == plan.old or parent.owner != plan.root)
		):
			added.append(node)
			plan.added_paths.append(str(plan.root.get_path_to(node)))
	var collisions := _plan_moves(plan, added)
	if not collisions.is_empty():
		return (
			MCPToolkitError.fail(
				"INVALID_STATE",
				(
					(
						"Added children would be renamed, breaking the paths that name them: "
						+ "%s; rename them first. The scene is unchanged."
					)
					% "; ".join(PackedStringArray(collisions))
				)
			)
		)
	_keep_place(plan)
	_keep_overrides(plan, state)
	_keep_editable(plan)
	var conflicts := _plan_links(plan, state)
	if not conflicts.is_empty():
		return (
			MCPToolkitError.fail(
				"INVALID_STATE",
				(
					(
						"The new scene already makes these connections differently: %s. The "
						+ "scene is unchanged."
					)
					% "; ".join(PackedStringArray(conflicts))
				)
			)
		)
	return {}


## Plans where each added child moves: the node at its parent's path in the fresh instance, or its
## root when the new scene lacks that path. Returns the children whose name a node there already
## has.
func _plan_moves(plan: Plan, added: Array[Node]) -> Array[String]:
	var collisions: Array[String] = []
	var taken: Dictionary[String, bool] = {}
	for child: Node in added:
		var move := Move.new()
		move.node = child
		move.name = child.name
		move.from = child.get_parent()
		move.index = child.get_index()
		var parent_path := plan.old.get_path_to(move.from)
		move.to = plan.fresh.get_node_or_null(parent_path)
		if move.to == null:
			move.to = plan.fresh
			plan.lost.append(
				"%s's parent %s (moved to the instance root)" % [child.name, parent_path]
			)
		var key := "%d/%s" % [move.to.get_instance_id(), child.name]
		if move.to.get_node_or_null(NodePath(String(child.name))) != null or taken.has(key):
			collisions.append("%s under %s" % [child.name, plan.fresh.get_path_to(move.to)])
		taken[key] = true
		_plan_owners(plan, move)
		plan.moves.append(move)
	return collisions


## Records every owner in the moved subtree, for undo to restore, and the node that takes each
## owner's place after; taking a node out of the tree clears an owner that is no longer its
## ancestor, so the move sets them again. An owner with no stand-in, or one that wouldn't be an
## ancestor, goes in lost.
func _plan_owners(plan: Plan, move: Move) -> void:
	for node: Node in _subtree(move.node):
		if plan.root.is_editable_instance(node):
			move.editable.append(node)
		if node.owner == null:
			continue
		var owner_after := _node_after(plan, str(plan.root.get_path_to(node.owner)))
		if owner_after != null and not _will_own(plan, move, node, owner_after):
			owner_after = null
		if owner_after == null:
			plan.lost.append("owner of %s" % plan.root.get_path_to(node))
		move.owned.append(node)
		move.owners_before.append(node.owner)
		move.owners_after.append(owner_after)


## Whether a node will be an ancestor of a moved node after the move: inside the moved subtree above
## it, the node it moves under or above that in the fresh instance, or above the instance.
func _will_own(plan: Plan, move: Move, node: Node, owner_after: Node) -> bool:
	if owner_after == move.node or move.node.is_ancestor_of(owner_after):
		return owner_after.is_ancestor_of(node)
	if owner_after == move.to or owner_after.is_ancestor_of(move.to):
		return true
	return owner_after == plan.parent or owner_after.is_ancestor_of(plan.parent)


## Gives the fresh instance the old one's effective local transform: what the old scene's root
## stores, or its class's default. _keep_overrides then sets what the edited scene overrides.
func _keep_place(plan: Plan) -> void:
	var kind := _kind(plan.old)
	if kind.is_empty():
		return
	if not plan.fresh.is_class(kind):
		plan.lost.append(
			(
				"transform (the old root is a %s, the new one a %s)"
				% [plan.old.get_class(), plan.fresh.get_class()]
			)
		)
		return
	var stored := _root_values(plan.old.scene_file_path)
	for name: StringName in _PLACE[kind]:
		plan.fresh.set(
			name,
			stored.get(name, ClassDB.class_get_property_default_value(plan.old.get_class(), name))
		)


## The class among _PLACE's that the node is, or &"" for a node with no place.
func _kind(node: Node) -> StringName:
	for kind: StringName in _PLACE:
		if node.is_class(kind):
			return kind
	return &""


## The property values a scene's root stores, its base scenes' included, by name.
func _root_values(scene: String) -> Dictionary[StringName, Variant]:
	var values: Dictionary[StringName, Variant] = {}
	var packed := ResourceLoader.load(scene) as PackedScene
	var state := packed.get_state() if packed != null else null
	while state != null and state.get_node_count() > 0:
		for property: int in state.get_node_property_count(0):
			var name := state.get_node_property_name(0, property)
			if not values.has(name):
				values[name] = state.get_node_property_value(0, property)
		state = state.get_base_scene_state()
	return values


## Copies what the edited scene stores for the instance's own nodes to the same paths in the fresh
## instance, and plans the node references the nodes that stay hold into the instance.
func _keep_overrides(plan: Plan, state: SceneState) -> void:
	for index: int in state.get_node_count():
		var path := _from_root(state.get_node_path(index))
		if _is_internal(plan, path):
			_keep_node(plan, state, index, path)
		else:
			_retarget(plan, state, index, path)


## Copies one internal node's properties and groups to its counterpart; a value the property can't
## hold goes in lost, and a node reference is planned as a Ref.
func _keep_node(plan: Plan, state: SceneState, index: int, path: String) -> void:
	var inner := _inner(plan, path)
	var target := plan.fresh.get_node_or_null(inner)
	for property: int in state.get_node_property_count(index):
		var name := state.get_node_property_name(index, property)
		var value: Variant = state.get_node_property_value(index, property)
		var info := _property(target, name)
		if info == null:
			plan.lost.append("%s:%s" % [path, name])
		elif _holds_nodes(info, value):
			_plan_ref(plan, Holder.of(target, path, info), value)
		elif _fits(info, value):
			target.set(name, value)
			if _holds_paths(info, value):
				_check_paths(plan, Holder.of(target, path, info), value)
		else:
			plan.lost.append(
				(
					"%s:%s (a %s can't hold %s)"
					% [path, name, type_string(info.type), type_string(typeof(value))]
				)
			)
	for group: String in state.get_node_groups(index):
		if target == null:
			plan.lost.append("%s group %s" % [path, group])
		else:
			target.add_to_group(group, true)


## Plans the node references a node that stays stores into the instance: left alone, they would
## still hold the old nodes once those leave the scene.
func _retarget(plan: Plan, state: SceneState, index: int, path: String) -> void:
	var node := plan.root.get_node_or_null(NodePath(path))
	if node == null:
		return
	for property: int in state.get_node_property_count(index):
		var value: Variant = state.get_node_property_value(index, property)
		var info := _property(node, state.get_node_property_name(index, property))
		if info == null or not _names_instance(plan, path, value):
			continue
		if _holds_nodes(info, value):
			_plan_ref(plan, Holder.of(node, path, info), value)
		elif _holds_paths(info, value):
			_check_paths(plan, Holder.of(node, path, info), value)


## Whether a stored reference, or an item of one, names the instance or one of its own nodes.
func _names_instance(plan: Plan, from: String, value: Variant) -> bool:
	for item: Variant in value as Array if value is Array else [value]:
		if item is NodePath and _is_internal(plan, _resolve_path(from, item)):
			return true
	return false


## The node's property, null when the node or the property is missing; a property only `in` the
## node, such as metadata, reads as a Variant.
func _property(node: Node, name: StringName) -> PropertyInfo:
	if node == null:
		return null
	for info: Dictionary in node.get_property_list():
		if StringName(str(info.get("name", ""))) == name:
			return PropertyInfo.of(info)
	return PropertyInfo.of({"name": name}) if name in node else null


## Whether a stored value is a node reference a scene keeps as a path: a NodePath for an object
## property, or an array of them, with null slots, for an array of objects.
func _holds_nodes(info: PropertyInfo, value: Variant) -> bool:
	if info.type == TYPE_OBJECT:
		return value is NodePath
	if (
		info.type != TYPE_ARRAY
		or not value is Array
		or not info.hint_string.begins_with("%d/" % TYPE_OBJECT)
	):
		return false
	return (value as Array).all(
		func(item: Variant) -> bool: return item == null or item is NodePath
	)


## Whether a stored value is a NodePath property's path, or an array of them; the scene keeps the
## path itself, which still names a node only where the new scene has one at it.
func _holds_paths(info: PropertyInfo, value: Variant) -> bool:
	if info.type == TYPE_NODE_PATH:
		return value is NodePath
	var is_typed := (
		info.hint_string.begins_with("%d/" % TYPE_NODE_PATH)
		or info.hint_string.begins_with("%d:" % TYPE_NODE_PATH)
		or (info.hint == PROPERTY_HINT_ARRAY_TYPE and info.hint_string == "NodePath")
	)
	return info.type == TYPE_ARRAY and value is Array and is_typed


## Lists in lost each path a NodePath property stores that names no node once the replacement is
## made; the paths stay as stored. An absolute path, or one that leaves the scene, isn't checked.
func _check_paths(plan: Plan, holder: Holder, value: Variant) -> void:
	for item: Variant in value as Array if value is Array else [value]:
		var reference: NodePath = item if item is NodePath else NodePath()
		var resolved := "" if reference.is_empty() else _resolve_path(holder.path, reference)
		if not resolved.is_empty() and _node_after(plan, resolved) == null:
			plan.lost.append("%s (%s names no node after the replacement)" % [holder.label(), item])


## Plans a node reference: resolves each path from the node's place before the replacement to the
## node standing there after, keeping null slots; one it can't resolve or that isn't of the
## property's class becomes null and goes in lost.
func _plan_ref(plan: Plan, holder: Holder, value: Variant) -> void:
	var is_array := holder.info.type == TYPE_ARRAY
	var resolved: Array[Node] = []
	for item: Variant in value as Array if is_array else [value]:
		resolved.append(_resolve_ref(plan, holder, item))
	var ref := Ref.new()
	ref.target = holder.node
	ref.property = holder.info.name
	ref.previous = holder.node.get(holder.info.name)
	if is_array:
		# A copy of the current value keeps the property's array type.
		var typed: Array = (ref.previous as Array).duplicate() if ref.previous is Array else []
		typed.clear()
		typed.append_array(resolved)
		ref.value = typed
	else:
		ref.value = resolved[0]
	plan.refs.append(ref)


## The node one stored reference names after the replacement, or null, in lost unless the slot was
## empty, when there is none or it isn't of the property's class.
func _resolve_ref(plan: Plan, holder: Holder, item: Variant) -> Node:
	var reference: NodePath = item if item is NodePath else NodePath()
	if reference.is_empty():
		return null
	var hint := holder.info.hint_string
	var classes := hint.get_slice(":", 1) if holder.info.type == TYPE_ARRAY else hint
	var node := _node_after(plan, _resolve_path(holder.path, reference))
	if node == null:
		plan.lost.append("%s (%s names no node after the replacement)" % [holder.label(), item])
	elif not _is_a(node, classes):
		plan.lost.append("%s (%s is not a %s)" % [holder.label(), item, classes])
		node = null
	return node


## The path from the scene root that a relative reference from a node, at a path from the root,
## names; "" for an absolute reference or one that leaves the scene.
func _resolve_path(from: String, reference: NodePath) -> String:
	if reference.is_absolute():
		return ""
	var parts: Array[String] = []
	if from != ".":
		parts.assign(from.split("/"))
	# Subnames (":property") name no node, so only the names count.
	for part: String in str(reference.get_concatenated_names()).split("/"):
		if part == "..":
			if parts.is_empty():
				return ""
			parts.pop_back()
		elif part != "." and not part.is_empty():
			parts.append(part)
	return "." if parts.is_empty() else "/".join(PackedStringArray(parts))


## Whether a value fits a property of its type: same type, int and float, the string types, or an
## object of the property's class.
func _fits(info: PropertyInfo, value: Variant) -> bool:
	var kind := typeof(value)
	if info.type == TYPE_NIL or kind == info.type:
		return (
			info.type != TYPE_OBJECT
			or value == null
			or _is_a(value, info.hint_string if info.hint == PROPERTY_HINT_RESOURCE_TYPE else "")
		)
	if info.type == TYPE_OBJECT:
		return value == null
	var numbers: Array[int] = [TYPE_INT, TYPE_FLOAT]
	var strings: Array[int] = [TYPE_STRING, TYPE_STRING_NAME]
	return (info.type in numbers and kind in numbers) or (info.type in strings and kind in strings)


## Whether an object is one of the comma-separated classes, engine or script, or any when there are
## none.
func _is_a(object: Object, classes: String) -> bool:
	if classes.strip_edges().is_empty():
		return true
	for name: String in classes.split(","):
		var wanted := name.strip_edges()
		if ClassDB.class_exists(wanted) and object.is_class(wanted):
			return true
		var script := object.get_script() as Script
		while script != null:
			if script.get_global_name() == wanted:
				return true
			script = script.get_base_script()
	return false


## Plans the editable-children marks the instance's own nodes carry, at the same paths in the fresh
## one.
func _keep_editable(plan: Plan) -> void:
	for node: Node in _subtree(plan.old):
		var is_own := _is_internal(plan, str(plan.root.get_path_to(node)))
		if not (is_own and plan.root.is_editable_instance(node)):
			continue
		var inner := plan.old.get_path_to(node)
		plan.editable.append(inner)
		if plan.fresh.get_node_or_null(inner) == null:
			plan.lost.append("editable children of %s" % inner)


## Plans each connection the edited scene authored with an end among the instance's own nodes: the
## old one to undo, if it's made, and the new one, if both ends after have the signal and method;
## one that can't be made goes in lost. Returns the connections the new scene already makes
## differently.
func _plan_links(plan: Plan, state: SceneState) -> Array[String]:
	var conflicts: Array[String] = []
	for index: int in state.get_connection_count():
		var source_path := _from_root(state.get_connection_source(index))
		var target_path := _from_root(state.get_connection_target(index))
		if not (_is_internal(plan, source_path) or _is_internal(plan, target_path)):
			continue
		var link := Link.new()
		link.signal_name = state.get_connection_signal(index)
		link.method = state.get_connection_method(index)
		link.binds = state.get_connection_binds(index)
		link.unbinds = state.get_connection_unbinds(index)
		link.flags = state.get_connection_flags(index)
		link.label = (
			"connection %s from %s to %s on %s"
			% [link.signal_name, source_path, link.method, target_path]
		)
		var source_before := plan.root.get_node_or_null(NodePath(source_path))
		var target_before := plan.root.get_node_or_null(NodePath(target_path))
		if source_before != null and target_before != null:
			link.before = _connection(source_before, link, target_before)
			link.source_before = source_before if link.before.is_valid() else null
		var conflict := _plan_link_after(plan, link, source_path, target_path)
		if not conflict.is_empty():
			conflicts.append(conflict)
		if link.source != null or link.source_before != null:
			plan.links.append(link)
	return conflicts


## Plans the connection between the nodes a link joins after the replacement; returns why the new
## scene conflicts with it, or "".
func _plan_link_after(plan: Plan, link: Link, source_path: String, target_path: String) -> String:
	var source := _node_after(plan, source_path)
	link.target = _node_after(plan, target_path)
	var missing := _missing_end(source, link.signal_name, link.target, link.method)
	if not missing.is_empty():
		plan.lost.append("%s (%s)" % [link.label, missing])
		return ""
	link.callable = _bound(Callable(link.target, link.method), link)
	if _connection(source, link, link.target).is_valid():
		return ""
	if _is_taken(source, link):
		return "%s (with other binds or flags)" % link.label
	link.source = source
	return ""


## Whether the source already connects the signal to the link's target and method, however bound:
## Godot refuses a second such connection.
func _is_taken(source: Node, link: Link) -> bool:
	for connection: Dictionary in source.get_signal_connection_list(link.signal_name):
		var callable: Callable = connection.get("callable")
		if callable.get_object() == link.target and callable.get_method() == link.method:
			return true
	return false


## The callable a scene makes for a connection: the binds added, then the unbinds, as SceneState
## does.
func _bound(callable: Callable, link: Link) -> Callable:
	var bound := callable.bindv(link.binds) if not link.binds.is_empty() else callable
	return bound.unbind(link.unbinds) if link.unbinds > 0 else bound


## The source's connection that is exactly the link's to the target: method, binds, unbinds and
## flags; an invalid Callable when there is none.
func _connection(source: Node, link: Link, target: Node) -> Callable:
	for connection: Dictionary in source.get_signal_connection_list(link.signal_name):
		var callable: Callable = connection.get("callable")
		var flags := int(connection.get("flags", 0)) & ~_CONNECT_INHERITED
		var is_end := callable.get_object() == target and callable.get_method() == link.method
		var is_binding := (
			callable.get_bound_arguments() == link.binds
			and callable.get_unbound_arguments_count() == link.unbinds
		)
		if is_end and is_binding and flags == link.flags:
			return callable
	return Callable()


## What a connection lacks after the replacement, or "" when both ends have the signal and method. A
## script that isn't a tool script runs as a placeholder in the editor, so its own lists are read
## too.
func _missing_end(
	source: Node, signal_name: StringName, target: Node, method: StringName
) -> String:
	if source == null:
		return "no source node"
	if not _has_signal(source, signal_name):
		return "no signal %s" % signal_name
	if target == null:
		return "no target node"
	if not _has_method(target, method):
		return "no method %s" % method
	return ""


## Whether the node has the signal, its placeholder script's included.
func _has_signal(node: Node, name: StringName) -> bool:
	if node.has_signal(name):
		return true
	var script := node.get_script() as Script
	while script != null:
		if script.has_script_signal(name):
			return true
		script = script.get_base_script()
	return false


## Whether the node has the method, its placeholder script's included.
func _has_method(node: Node, name: StringName) -> bool:
	if node.has_method(name):
		return true
	var script := node.get_script() as Script
	while script != null:
		for info: Dictionary in script.get_script_method_list():
			if info.get("name") == name:
				return true
		script = script.get_base_script()
	return false


## The swap as a transaction: the instance, each added child with its owners, the editable marks,
## the node references, and the connections, each a step checked as it's applied.
func _transaction(plan: Plan) -> Transaction:
	var transaction := Transaction.new()
	transaction.step(func() -> Array[String]: return _check_swap(plan))
	transaction.forward(plan.parent, &"remove_child", [plan.old])
	transaction.forward(plan.parent, &"add_child", [plan.fresh])
	transaction.forward(plan.parent, &"move_child", [plan.fresh, plan.index])
	transaction.forward(plan.fresh, &"set_owner", [plan.owner])
	# The old node returns before its children do, so their owners are its ancestors again.
	transaction.back(plan.parent, &"remove_child", [plan.fresh])
	transaction.back(plan.parent, &"add_child", [plan.old])
	transaction.back(plan.parent, &"move_child", [plan.old, plan.index])
	transaction.back(plan.old, &"set_owner", [plan.owner])
	for move: Move in plan.moves:
		_move_step(transaction, move, plan.root)
	transaction.step(func() -> Array[String]: return _check_editable(plan))
	# Taking a node out of the tree drops the scene's editable mark on it, so both ways set it
	# again.
	for path: NodePath in plan.editable:
		var node := plan.fresh.get_node_or_null(path)
		if node != null:
			transaction.forward(plan.root, &"set_editable_instance", [node, true])
		transaction.back(plan.root, &"set_editable_instance", [plan.old.get_node(path), true])
	transaction.step(func() -> Array[String]: return _check_refs(plan))
	for ref: Ref in plan.refs:
		transaction.forward(ref.target, &"set", [ref.property, ref.value])
		transaction.back(ref.target, &"set", [ref.property, ref.previous])
	transaction.step(func() -> Array[String]: return _check_links(plan))
	for link: Link in plan.links:
		_link_step(transaction, link)
	return transaction


func _move_step(transaction: Transaction, move: Move, root: Node) -> void:
	transaction.step(func() -> Array[String]: return _check_move(move))
	transaction.forward(move.from, &"remove_child", [move.node])
	transaction.forward(move.to, &"add_child", [move.node])
	transaction.back(move.to, &"remove_child", [move.node])
	transaction.back(move.from, &"add_child", [move.node])
	transaction.back(move.from, &"move_child", [move.node, move.index])
	for i: int in move.owned.size():
		if move.owners_after[i] != null:
			transaction.forward(move.owned[i], &"set_owner", [move.owners_after[i]])
		transaction.back(move.owned[i], &"set_owner", [move.owners_before[i]])
	# The scene marks editable children by path, which a move can change.
	for node: Node in move.editable:
		transaction.forward(root, &"set_editable_instance", [node, true])
		transaction.back(root, &"set_editable_instance", [node, true])


func _link_step(transaction: Transaction, link: Link) -> void:
	if link.source_before != null:
		transaction.forward(link.source_before, &"disconnect", [link.signal_name, link.before])
	if link.source != null:
		transaction.forward(link.source, &"connect", [link.signal_name, link.callable, link.flags])
		transaction.back(link.source, &"disconnect", [link.signal_name, link.callable])
	if link.source_before != null:
		transaction.back(
			link.source_before, &"connect", [link.signal_name, link.before, link.flags]
		)


func _check_swap(plan: Plan) -> Array[String]:
	var problems: Array[String] = []
	if (
		plan.fresh.get_parent() != plan.parent
		or plan.fresh.get_index() != plan.index
		or plan.fresh.owner != plan.owner
	):
		problems.append("the new instance isn't in the old one's place")
	if plan.old.is_inside_tree():
		problems.append("the old instance is still in the scene")
	return problems


func _check_move(move: Move) -> Array[String]:
	var problems: Array[String] = []
	if move.node.get_parent() != move.to or move.node.name != move.name:
		problems.append("%s didn't move" % move.name)
	for i: int in move.owned.size():
		if move.owners_after[i] != null and move.owned[i].owner != move.owners_after[i]:
			problems.append("%s didn't keep its owner" % move.owned[i].name)
	return problems


func _check_editable(plan: Plan) -> Array[String]:
	var problems: Array[String] = []
	for path: NodePath in plan.editable:
		var node := plan.fresh.get_node_or_null(path)
		if node != null and not plan.root.is_editable_instance(node):
			problems.append("%s isn't editable" % path)
	return problems


func _check_refs(plan: Plan) -> Array[String]:
	var problems: Array[String] = []
	for ref: Ref in plan.refs:
		if ref.target.get(ref.property) != ref.value:
			problems.append("%s:%s wasn't set" % [plan.root.get_path_to(ref.target), ref.property])
	return problems


func _check_links(plan: Plan) -> Array[String]:
	var problems: Array[String] = []
	for link: Link in plan.links:
		if link.source != null and not _connection(link.source, link, link.target).is_valid():
			problems.append("%s wasn't made" % link.label)
		if (
			link.source_before != null
			and link.source_before.is_connected(link.signal_name, link.before)
		):
			problems.append("the old %s wasn't removed" % link.label)
	return problems


## The scene as sorted lines to compare before and after: each node's identity, place, owner,
## instance and editable mark, each connection into it, and the node references the plan sets on
## nodes that stay. Sorted, as reconnecting reorders a node's connections without changing them.
func _snapshot(plan: Plan) -> PackedStringArray:
	var lines := PackedStringArray()
	for node: Node in _subtree(plan.root):
		var owner_id := node.owner.get_instance_id() if node.owner != null else 0
		(
			lines.append(
				(
					"%d %s %d %d %s %s"
					% [
						node.get_instance_id(),
						plan.root.get_path_to(node),
						owner_id,
						node.get_index(),
						node.scene_file_path,
						plan.root.is_editable_instance(node),
					]
				)
			)
		)
		for connection: Dictionary in node.get_incoming_connections():
			lines.append(_connection_line(connection))
	for ref: Ref in plan.refs:
		if ref.target.is_inside_tree():
			var value: Variant = ref.target.get(ref.property)
			lines.append("%d:%s=%s" % [ref.target.get_instance_id(), ref.property, value])
	lines.sort()
	return lines


## One incoming connection as a snapshot line: its source and target by instance id, the signal and
## method, the binds, unbinds and flags, the editor's inherited mark aside.
func _connection_line(connection: Dictionary) -> String:
	var source_signal: Signal = connection.get("signal")
	var callable: Callable = connection.get("callable")
	var flags := int(connection.get("flags", 0)) & ~_CONNECT_INHERITED
	return (
		"connection %d.%s -> %d.%s %s -%d %d"
		% [
			source_signal.get_object_id(),
			source_signal.get_name(),
			callable.get_object_id(),
			callable.get_method(),
			callable.get_bound_arguments(),
			callable.get_unbound_arguments_count(),
			flags,
		]
	)


## A SceneState path ("." or "./A/B") as a path from the scene root ("." or "A/B").
func _from_root(path: NodePath) -> String:
	return str(path).trim_prefix("./")


## Whether a path from the scene root names the instance or one of its own nodes, not an added one.
func _is_internal(plan: Plan, path: String) -> bool:
	if path != plan.path and not path.begins_with(plan.path + "/"):
		return false
	for added: String in plan.added_paths:
		if path == added or path.begins_with(added + "/"):
			return false
	return true


## A path from the scene root, within the instance, as a path from the instance.
func _inner(plan: Plan, path: String) -> NodePath:
	return NodePath("." + path.trim_prefix(plan.path))


## The node a path from the scene root names once the replacement is made; null for "".
func _node_after(plan: Plan, path: String) -> Node:
	if path.is_empty():
		return null
	if _is_internal(plan, path):
		return plan.fresh.get_node_or_null(_inner(plan, path))
	return plan.root.get_node_or_null(NodePath(path))


## The node and every descendant, internal ones included.
func _subtree(node: Node) -> Array[Node]:
	var nodes: Array[Node] = [node]
	for child: Node in node.get_children(true):
		nodes.append_array(_subtree(child))
	return nodes
