@tool
class_name GodotDevMcpExtension
extends MCPToolkitExtension
## godot-dev's tools for the godot-mcp-toolkit editor bridge. godot-dev copies this file into a project
## as addons/godot_dev_mcp/godot_dev_mcp_extension.gd, replacing only a copy with an older VERSION; the
## toolkit discovers it by its base class.
##
## godot_dev_editor.replace_instance makes an instanced node in the edited scene instance another scene, as
## the editor's Replace with Branch Scene does, in one undoable action. It keeps what the edited scene
## authored that the new scene can take: name, index, owner, groups, the instance root's transform,
## property overrides and editable children at paths the new scene also has, children added under the
## instance, and connections. It refuses a scene with unsaved changes (Godot 4.7 and later), and leaves
## the scene unsaved: an await here would be cancelled when the toolkit's extension watcher reloads this
## script during a save, so godot-dev saves with editor_save_scene next.

## This file's version: godot-dev overwrites a project's copy only when that copy's is lower.
const VERSION := 2

const _TRANSFORM_PROPERTIES: Array[StringName] = [
	&"transform", &"position", &"rotation", &"scale", &"skew", &"size",
]


## One replacement as it is planned: the nodes it swaps and what it couldn't keep.
class Plan:
	var root: Node
	var old: Node
	var fresh: Node
	## The instance's path from the scene root.
	var path: String
	var new_scene: String
	## The topmost nodes the edited scene added under the instance, and their paths from the root.
	var added: Array[Node] = []
	var added_paths: Array[String] = []
	## The instance's own nodes the scene opens as editable children, by path from the instance.
	var editable: Array[NodePath] = []
	var lost: Array[String] = []


## One connection the edited scene authored, between the nodes it joins after the replacement.
class Link:
	var source: Node
	var signal_name: StringName
	var callable: Callable
	var flags: int


func register(registry: MCPToolkitCommandRegistry, _server: Node) -> void:
	var options := MCPToolkitExtensionOptions.new(
		"Replace the scene an instanced node of the edited scene instances, in place and undoably; save it with editor_save_scene after.",
	)
	options.with_input_schema({
		"type": "object",
		"properties": {
			"scene": {"type": "string", "description": "The edited scene's res:// path."},
			"node_path": {"type": "string", "description": "The instanced node, relative to the scene root."},
			"new_scene": {"type": "string", "description": "The res:// scene the node instances instead."},
		},
		"required": ["scene", "node_path", "new_scene"],
	}).mark_destructive().with_timeout_ms(120_000)
	registry.add("godot_dev_editor.replace_instance", _replace_instance, options)


# Error codes come from MCPToolkitError.CODES: fail() asserts it, and a failed assert in the editor
# returns no error at all.
func _replace_instance(params: Dictionary) -> Dictionary:
	var plan := Plan.new()
	var error := _validate(params, plan)
	if not error.is_empty():
		return error
	var state := _saved_state(plan.root.scene_file_path)
	if state == null:
		plan.fresh.free()
		return MCPToolkitError.fail("LOAD_FAILED", "%s could not be loaded to read its overrides; the scene is unchanged." % plan.root.scene_file_path)
	_capture(plan, state)
	var links := _links(plan, state)
	var previous := plan.old.scene_file_path
	_commit(plan, links)
	return MCPToolkitSuccess.ok({
		"node": plan.path,
		"previous": previous,
		"instance": plan.new_scene,
		"lost": plan.lost,
		"undoable": true,
	})


## Fills the plan's root, old node and fresh instance, or returns the error that stops the call before
## anything in the scene changes.
func _validate(params: Dictionary, plan: Plan) -> Dictionary:
	var scene := str(params.get("scene", ""))
	plan.new_scene = str(params.get("new_scene", ""))
	plan.root = EditorInterface.get_edited_scene_root()
	if plan.root == null or plan.root.scene_file_path != scene:
		return MCPToolkitError.fail("NO_SCENE", "%s is not the edited scene; open it first." % scene)
	if _is_unsaved(scene):
		return MCPToolkitError.fail("INVALID_STATE", "%s has unsaved changes; save or revert them first." % scene)
	var wanted := str(params.get("node_path", ""))
	plan.old = plan.root.get_node_or_null(NodePath(wanted))
	if plan.old == null:
		return MCPToolkitError.fail("NOT_FOUND", "The scene has no node %s." % wanted)
	if plan.old == plan.root or plan.old.scene_file_path.is_empty():
		return MCPToolkitError.fail("INVALID_PARAMS", "%s is not an instanced node below the root." % wanted)
	plan.path = str(plan.root.get_path_to(plan.old))
	var packed := ResourceLoader.load(plan.new_scene) as PackedScene
	if packed == null:
		return MCPToolkitError.fail("LOAD_FAILED", "%s is not a scene." % plan.new_scene)
	plan.fresh = packed.instantiate(PackedScene.GEN_EDIT_STATE_INSTANCE)
	if plan.fresh == null:
		return MCPToolkitError.fail("FAILED", "%s could not be instantiated; the scene is unchanged." % plan.new_scene)
	plan.fresh.name = plan.old.name
	return {}


## Whether the scene has unsaved changes. Godot below 4.7 binds no query, so there it reads as saved.
func _is_unsaved(scene: String) -> bool:
	if not EditorInterface.has_method(&"get_unsaved_scenes"):
		return false
	var unsaved: PackedStringArray = EditorInterface.call(&"get_unsaved_scenes")
	return scene in unsaved


## The scene as saved, which holds only what it authored; packing the edited root instead would take
## in runtime state, such as what a @tool script's _ready sets. The scene has no unsaved changes, so
## the file is current.
func _saved_state(scene: String) -> SceneState:
	var packed := ResourceLoader.load(scene, "PackedScene", ResourceLoader.CACHE_MODE_IGNORE) as PackedScene
	return packed.get_state() if packed != null else null


## Finds the added children and gives the fresh instance the old one's place and authored values.
func _capture(plan: Plan, state: SceneState) -> void:
	for node: Node in _subtree(plan.old):
		var parent := node.get_parent()
		if node != plan.old and node.owner == plan.root and (parent == plan.old or parent.owner != plan.root):
			plan.added.append(node)
			plan.added_paths.append(str(plan.root.get_path_to(node)))
	_keep_place(plan)
	_keep_overrides(plan, state)
	for node: Node in _subtree(plan.old):
		var inner := plan.old.get_path_to(node)
		var is_own := node == plan.old or node.owner != plan.root
		if not (is_own and plan.root.is_editable_instance(node)):
			continue
		plan.editable.append(inner)
		if plan.fresh.get_node_or_null(inner) == null:
			plan.lost.append("editable children of %s" % inner)


## Sets the transform properties the old scene's root stores, so the edited scene's overrides of the
## rest leave the replacement where the old instance stood.
func _keep_place(plan: Plan) -> void:
	var base_scene := ResourceLoader.load(plan.old.scene_file_path) as PackedScene
	if base_scene == null:
		return
	var base := base_scene.get_state()
	for property: int in base.get_node_property_count(0):
		var name := base.get_node_property_name(0, property)
		if name in _TRANSFORM_PROPERTIES and name in plan.fresh:
			plan.fresh.set(name, base.get_node_property_value(0, property))


## Copies the properties and groups the edited scene stores for the instance's own nodes to the same
## paths in the fresh instance.
func _keep_overrides(plan: Plan, state: SceneState) -> void:
	for index: int in state.get_node_count():
		var path := _from_root(state.get_node_path(index))
		if not _is_internal(plan, path):
			continue
		var inner := _inner(plan, path)
		var target := plan.fresh.get_node_or_null(inner)
		for property: int in state.get_node_property_count(index):
			var name := state.get_node_property_name(index, property)
			if target != null and name in target:
				target.set(name, state.get_node_property_value(index, property))
			else:
				plan.lost.append("%s:%s" % [inner, name])
		for group: String in state.get_node_groups(index):
			if target == null:
				plan.lost.append("%s group %s" % [inner, group])
			else:
				target.add_to_group(group, true)


## The connections the edited scene authored with an end among the instance's own nodes, between the
## nodes they join after the replacement; one whose end the new scene lacks goes in lost.
func _links(plan: Plan, state: SceneState) -> Array[Link]:
	var links: Array[Link] = []
	for index: int in state.get_connection_count():
		var source_path := _from_root(state.get_connection_source(index))
		var target_path := _from_root(state.get_connection_target(index))
		if not (_is_internal(plan, source_path) or _is_internal(plan, target_path)):
			continue
		var link := Link.new()
		link.source = _after(plan, source_path)
		link.signal_name = state.get_connection_signal(index)
		var method := state.get_connection_method(index)
		var target := _after(plan, target_path)
		if link.source == null or target == null:
			plan.lost.append("connection %s.%s -> %s.%s" % [source_path, link.signal_name, target_path, method])
			continue
		link.callable = Callable(target, method)
		var unbinds := state.get_connection_unbinds(index)
		link.callable = link.callable.unbind(unbinds) if unbinds > 0 else link.callable.bindv(state.get_connection_binds(index))
		link.flags = state.get_connection_flags(index)
		if not link.source.is_connected(link.signal_name, link.callable):
			links.append(link)
	return links


## Swaps the fresh instance in as one undoable action, moving the added children and making the links.
func _commit(plan: Plan, links: Array[Link]) -> void:
	var history := EditorInterface.get_editor_undo_redo()
	var parent := plan.old.get_parent()
	var index := plan.old.get_index()
	history.create_action("Replace Instance", UndoRedo.MERGE_DISABLE, plan.root)
	history.add_do_method(parent, &"remove_child", plan.old)
	history.add_do_method(parent, &"add_child", plan.fresh)
	history.add_do_method(parent, &"move_child", plan.fresh, index)
	history.add_do_method(plan.fresh, &"set_owner", plan.root)
	# Undo steps run in the order they're added: the old node returns before its children do.
	history.add_undo_method(parent, &"remove_child", plan.fresh)
	history.add_undo_method(parent, &"add_child", plan.old)
	history.add_undo_method(parent, &"move_child", plan.old, index)
	history.add_undo_method(plan.old, &"set_owner", plan.root)
	_move_added(plan, history)
	# Taking a node out of the tree drops the scene's editable mark on it, so both ways set it again.
	for path: NodePath in plan.editable:
		var node := plan.fresh.get_node_or_null(path)
		if node != null:
			history.add_do_method(plan.root, &"set_editable_instance", node, true)
		history.add_undo_method(plan.root, &"set_editable_instance", plan.old.get_node(path), true)
	for link: Link in links:
		history.add_do_method(link.source, &"connect", link.signal_name, link.callable, link.flags)
		history.add_undo_method(link.source, &"disconnect", link.signal_name, link.callable)
	history.add_do_reference(plan.fresh)
	history.add_undo_reference(plan.old)
	history.commit_action()


## Moves each added child to the node at its parent's path in the fresh instance, or its root when the
## new scene lacks that path, and back on undo; taking a node out of the tree clears its owner, so both
## ways set it again.
func _move_added(plan: Plan, history: EditorUndoRedoManager) -> void:
	for child: Node in plan.added:
		var from := child.get_parent()
		var parent_path := plan.old.get_path_to(from)
		var to := plan.fresh.get_node_or_null(parent_path)
		if to == null:
			to = plan.fresh
			plan.lost.append("%s's parent %s (moved to the instance root)" % [child.name, parent_path])
		history.add_do_method(from, &"remove_child", child)
		history.add_do_method(to, &"add_child", child, true)
		history.add_undo_method(to, &"remove_child", child)
		history.add_undo_method(from, &"add_child", child)
		history.add_undo_method(from, &"move_child", child, child.get_index())
		for node: Node in _subtree(child):
			if node.owner == plan.root:
				history.add_do_method(node, &"set_owner", plan.root)
				history.add_undo_method(node, &"set_owner", plan.root)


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


## The node a path from the scene root names once the replacement is made.
func _after(plan: Plan, path: String) -> Node:
	if _is_internal(plan, path):
		return plan.fresh.get_node_or_null(_inner(plan, path))
	return plan.root.get_node_or_null(NodePath(path))


## The node and every descendant, internal ones included.
func _subtree(node: Node) -> Array[Node]:
	var nodes: Array[Node] = [node]
	for child: Node in node.get_children(true):
		nodes.append_array(_subtree(child))
	return nodes
