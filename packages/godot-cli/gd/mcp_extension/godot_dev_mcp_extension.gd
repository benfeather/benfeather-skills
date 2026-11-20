@tool
class_name GodotDevMcpExtension
extends MCPToolkitExtension
## godot-dev's tools for the godot-mcp-toolkit editor bridge. godot-dev copies this file into a project
## as addons/godot_dev_mcp/godot_dev_mcp_extension.gd, replacing only a copy with an older VERSION; the
## toolkit discovers it by its base class.
##
## godot_dev_editor.replace_instance makes an instanced node in the edited scene instance another scene, as
## the editor's Replace with Branch Scene does, in one undoable action. It keeps what the edited scene
## authored that the new scene can take: name, index, owner, groups, the instance root's effective
## transform, property overrides (node references resolved in the final tree) and editable children at
## paths the new scene also has, children added under the instance, and connections, moving each
## connection off the old nodes. It checks every end and name before changing anything, checks the result
## after, and undoes the action when it didn't take. It refuses a scene with unsaved changes (Godot 4.7
## and later) and a new scene that is, or depends on, the edited one.
##
## It leaves the scene unsaved: godot_dev_editor.save_scene saves it next, refusing unless the edited
## scene is still that scene and the node instances the new scene. The save is its own call because an
## await in the replacement would be cancelled when the toolkit's extension watcher reloads this script
## after a save; save_scene doesn't await, and the watcher's rescan is debounced past its return.

## This file's version: godot-dev overwrites a project's copy only when that copy's is lower.
const VERSION := 3

## The properties that place a node, by the class that has them, in the order they're set.
const _PLACE := {
	&"Node3D": [&"transform"],
	&"Node2D": [&"position", &"rotation", &"scale", &"skew"],
	&"Control": [
		&"anchor_left", &"anchor_top", &"anchor_right", &"anchor_bottom",
		&"offset_left", &"offset_top", &"offset_right", &"offset_bottom",
		&"rotation", &"scale", &"pivot_offset",
	],
}


## One replacement as it is planned: the nodes it swaps, what moves, and what it couldn't keep.
class Plan:
	var root: Node
	var old: Node
	var fresh: Node
	var parent: Node
	var index: int
	var owner: Node
	## The instance's path from the scene root.
	var path: String
	var new_scene: String
	## The topmost nodes the edited scene added under the instance, and their paths from the root.
	var added_paths: Array[String] = []
	var moves: Array[Move] = []
	## The instance's own nodes the scene opens as editable children, by path from the instance.
	var editable: Array[NodePath] = []
	var refs: Array[Ref] = []
	var links: Array[Link] = []
	var lost: Array[String] = []


## One added child: where it moves, and the owner of each node in its subtree before and after.
class Move:
	var node: Node
	var name: StringName
	var from: Node
	var to: Node
	var index: int
	var owned: Array[Node] = []
	var owners_before: Array[Node] = []
	var owners_after: Array[Node] = []


## A node reference the edited scene stores for one of the instance's own nodes, resolved in the final
## tree: a Node, or a typed array of them.
class Ref:
	var target: Node
	var property: StringName
	var value: Variant
	var previous: Variant


## One connection the edited scene authored with an end among the instance's own nodes: the one made
## between the old nodes, if any, and the one to make between the nodes it joins after, if it can.
class Link:
	var source_before: Node
	var callable_before: Callable
	var source: Node
	var signal_name: StringName
	var callable: Callable
	var flags: int


func register(registry: MCPToolkitCommandRegistry, _server: Node) -> void:
	var scene_schema := {
		"type": "object",
		"properties": {
			"scene": {"type": "string", "description": "The edited scene's res:// path."},
			"node_path": {"type": "string", "description": "The instanced node, relative to the scene root."},
			"new_scene": {"type": "string", "description": "The res:// scene the node instances instead."},
		},
		"required": ["scene", "node_path", "new_scene"],
	}
	var replace := MCPToolkitExtensionOptions.new(
		"Replace the scene an instanced node of the edited scene instances, in place and undoably; save it with godot_dev_editor.save_scene after.",
	)
	replace.with_input_schema(scene_schema).mark_destructive().with_timeout_ms(120_000)
	registry.add("godot_dev_editor.replace_instance", _replace_instance, replace)
	var save := MCPToolkitExtensionOptions.new(
		"Save the edited scene after godot_dev_editor.replace_instance, only while it is that scene and its node instances the new scene.",
	)
	save.with_input_schema(scene_schema).with_timeout_ms(120_000)
	registry.add("godot_dev_editor.save_scene", _save_scene, save)


# Error codes come from MCPToolkitError.CODES: fail() asserts it, and a failed assert in the editor
# returns no error at all.
func _replace_instance(params: Dictionary) -> Dictionary:
	var plan := Plan.new()
	var error := _validate(params, plan)
	if error.is_empty():
		error = _plan(plan)
	if not error.is_empty():
		if plan.fresh != null:
			plan.fresh.free()
		return error
	var previous := plan.old.scene_file_path
	_commit(plan)
	var problems := _check(plan)
	if not problems.is_empty():
		var history := EditorInterface.get_editor_undo_redo()
		history.get_history_undo_redo(history.get_object_history_id(plan.root)).undo()
		return MCPToolkitError.fail("FAILED", "The replacement didn't take, so it was undone and the scene is unchanged: %s." % "; ".join(PackedStringArray(problems)))
	return MCPToolkitSuccess.ok({
		"node": plan.path,
		"previous": previous,
		"instance": plan.new_scene,
		"lost": plan.lost,
		"undoable": true,
	})


## Saves the edited scene, refusing unless it is the scene named and its node instances the new scene,
## so a save never lands on another scene or one the replacement didn't change.
func _save_scene(params: Dictionary) -> Dictionary:
	var scene := str(params.get("scene", ""))
	var root := EditorInterface.get_edited_scene_root()
	if root == null or root.scene_file_path != scene:
		return MCPToolkitError.fail("NO_SCENE", "%s is no longer the edited scene; not saved." % scene)
	var node := root.get_node_or_null(NodePath(str(params.get("node_path", ""))))
	var instance := str(params.get("new_scene", ""))
	if node == null or node.scene_file_path != instance:
		return MCPToolkitError.fail("INVALID_STATE", "%s has no node %s instancing %s; not saved." % [scene, params.get("node_path"), instance])
	var error := EditorInterface.save_scene()
	if error != OK:
		return MCPToolkitError.fail("FAILED", "Saving %s failed: %s." % [scene, error_string(error)])
	if _is_unsaved(scene):
		return MCPToolkitError.fail("FAILED", "%s still has unsaved changes after the save." % scene)
	return MCPToolkitSuccess.ok({"saved": scene})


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
	if plan.old.owner != plan.root:
		return MCPToolkitError.fail("INVALID_PARAMS", "%s belongs to another instance, not the edited scene; replace it in its own scene." % wanted)
	if plan.new_scene == scene or _depends_on(plan.new_scene, scene, {}):
		return MCPToolkitError.fail("INVALID_PARAMS", "%s is or depends on %s, so instancing it there would make a cycle." % [plan.new_scene, scene])
	plan.path = str(plan.root.get_path_to(plan.old))
	plan.parent = plan.old.get_parent()
	plan.index = plan.old.get_index()
	plan.owner = plan.old.owner
	var packed := ResourceLoader.load(plan.new_scene) as PackedScene
	if packed == null:
		return MCPToolkitError.fail("LOAD_FAILED", "%s is not a scene." % plan.new_scene)
	plan.fresh = packed.instantiate(PackedScene.GEN_EDIT_STATE_INSTANCE)
	if plan.fresh == null:
		return MCPToolkitError.fail("FAILED", "%s could not be instantiated; the scene is unchanged." % plan.new_scene)
	plan.fresh.name = plan.old.name
	return {}


## Whether a resource depends on the scene, directly or through its dependencies'.
func _depends_on(path: String, scene: String, seen: Dictionary) -> bool:
	for entry: String in ResourceLoader.get_dependencies(path):
		# An entry is "uid::type::path", or a bare path.
		var dependency := entry.get_slice("::", entry.get_slice_count("::") - 1)
		if dependency.begins_with("uid://") and ResourceUID.has_id(ResourceUID.text_to_id(dependency)):
			dependency = ResourceUID.get_id_path(ResourceUID.text_to_id(dependency))
		if dependency == scene:
			return true
		if not seen.has(dependency):
			seen[dependency] = true
			if _depends_on(dependency, scene, seen):
				return true
	return false


## Whether the scene has unsaved changes. Godot below 4.7 binds no query, so there it reads as saved.
func _is_unsaved(scene: String) -> bool:
	if not EditorInterface.has_method(&"get_unsaved_scenes"):
		return false
	var unsaved: PackedStringArray = EditorInterface.call(&"get_unsaved_scenes")
	return scene in unsaved


## Plans everything the swap keeps, or returns the error that refuses it with the scene unchanged.
func _plan(plan: Plan) -> Dictionary:
	# The scene as saved holds only what it authored; packing the edited root instead would take in
	# runtime state, such as what a @tool script's _ready sets. The scene has no unsaved changes, so the
	# file is current.
	var packed := ResourceLoader.load(plan.root.scene_file_path, "PackedScene", ResourceLoader.CACHE_MODE_IGNORE) as PackedScene
	if packed == null:
		return MCPToolkitError.fail("LOAD_FAILED", "%s could not be loaded to read its overrides; the scene is unchanged." % plan.root.scene_file_path)
	var state := packed.get_state()
	var added: Array[Node] = []
	for node: Node in _subtree(plan.old):
		var parent := node.get_parent()
		if node != plan.old and node.owner == plan.root and (parent == plan.old or parent.owner != plan.root):
			added.append(node)
			plan.added_paths.append(str(plan.root.get_path_to(node)))
	var collisions := _plan_moves(plan, added)
	if not collisions.is_empty():
		return MCPToolkitError.fail("INVALID_STATE", "Added children would be renamed, breaking the paths that name them: %s; rename them first. The scene is unchanged." % "; ".join(PackedStringArray(collisions)))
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
	_plan_links(plan, state)
	return {}


## Plans where each added child moves: the node at its parent's path in the fresh instance, or its root
## when the new scene lacks that path. Returns the children whose name a node there already has.
func _plan_moves(plan: Plan, added: Array[Node]) -> Array[String]:
	var collisions: Array[String] = []
	var taken := {}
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
			plan.lost.append("%s's parent %s (moved to the instance root)" % [child.name, parent_path])
		var key := "%d/%s" % [move.to.get_instance_id(), child.name]
		if move.to.get_node_or_null(NodePath(String(child.name))) != null or taken.has(key):
			collisions.append("%s under %s" % [child.name, plan.fresh.get_path_to(move.to)])
		taken[key] = true
		# Taking a node out of the tree clears an owner that is no longer its ancestor, so the move sets
		# each node's owner again, mapped to the node that stands in its place after.
		for node: Node in _subtree(child):
			if node.owner == null:
				continue
			var owner_after := _after(plan, str(plan.root.get_path_to(node.owner)))
			if owner_after == null:
				plan.lost.append("owner of %s" % plan.root.get_path_to(node))
				continue
			move.owned.append(node)
			move.owners_before.append(node.owner)
			move.owners_after.append(owner_after)
		plan.moves.append(move)
	return collisions


## Gives the fresh instance the old one's effective local transform: what the old scene's root stores,
## or its class's default. _keep_overrides then sets what the edited scene overrides.
func _keep_place(plan: Plan) -> void:
	var kind := _kind(plan.old)
	if kind.is_empty():
		return
	if not plan.fresh.is_class(kind):
		plan.lost.append("transform (the old root is a %s, the new one a %s)" % [plan.old.get_class(), plan.fresh.get_class()])
		return
	var stored := _root_values(plan.old.scene_file_path)
	for name: StringName in _PLACE[kind]:
		plan.fresh.set(name, stored.get(name, ClassDB.class_get_property_default_value(plan.old.get_class(), name)))


## The class among _PLACE's that the node is, or "" for a node with no place.
func _kind(node: Node) -> StringName:
	for kind: StringName in _PLACE:
		if node.is_class(kind):
			return kind
	return &""


## The property values a scene's root stores, its base scenes' included, by name.
func _root_values(scene: String) -> Dictionary:
	var values := {}
	var packed := ResourceLoader.load(scene) as PackedScene
	var state := packed.get_state() if packed != null else null
	while state != null and state.get_node_count() > 0:
		for property: int in state.get_node_property_count(0):
			var name := state.get_node_property_name(0, property)
			if not values.has(name):
				values[name] = state.get_node_property_value(0, property)
		state = state.get_base_scene_state()
	return values


## Copies the properties and groups the edited scene stores for the instance's own nodes to the same
## paths in the fresh instance; a value the property can't hold goes in lost, and a node reference is
## planned as a Ref.
func _keep_overrides(plan: Plan, state: SceneState) -> void:
	for index: int in state.get_node_count():
		var path := _from_root(state.get_node_path(index))
		if not _is_internal(plan, path):
			continue
		var inner := _inner(plan, path)
		var target := plan.fresh.get_node_or_null(inner)
		for property: int in state.get_node_property_count(index):
			var name := state.get_node_property_name(index, property)
			var value: Variant = state.get_node_property_value(index, property)
			var info := _property(target, name)
			if info.is_empty():
				plan.lost.append("%s:%s" % [inner, name])
			elif _holds_nodes(info, value):
				_plan_ref(plan, target, path, info, value)
			elif _fits(info, value):
				target.set(name, value)
			else:
				plan.lost.append("%s:%s (a %s can't hold %s)" % [inner, name, type_string(info.type), type_string(typeof(value))])
		for group: String in state.get_node_groups(index):
			if target == null:
				plan.lost.append("%s group %s" % [inner, group])
			else:
				target.add_to_group(group, true)


## The property's info on the node, {} when the node or the property is missing; a property only `in`
## the node, such as metadata, reads as a Variant.
func _property(node: Node, name: StringName) -> Dictionary:
	if node == null:
		return {}
	for info: Dictionary in node.get_property_list():
		if info.name == name:
			return info
	return {"name": name, "type": TYPE_NIL, "hint": PROPERTY_HINT_NONE, "hint_string": ""} if name in node else {}


## Whether a stored value is a node reference a scene keeps as a path: a NodePath for an object
## property, or an array of them for an array of objects.
func _holds_nodes(info: Dictionary, value: Variant) -> bool:
	if info.type == TYPE_OBJECT:
		return value is NodePath
	if info.type != TYPE_ARRAY or not value is Array or not str(info.hint_string).begins_with("%d/" % TYPE_OBJECT):
		return false
	return (value as Array).all(func(item: Variant) -> bool: return item is NodePath)


## Plans a node reference: resolves each path from the target's place in the final tree, and checks the
## node it names has the property's class; one it can't resolve or that doesn't fit goes in lost.
func _plan_ref(plan: Plan, target: Node, path: String, info: Dictionary, value: Variant) -> void:
	var label := "%s:%s" % [_inner(plan, path), info.name]
	var is_array: bool = info.type == TYPE_ARRAY
	var classes := str(info.hint_string).get_slice(":", 1) if is_array else str(info.hint_string)
	var resolved: Array[Node] = []
	for reference: NodePath in (value as Array if is_array else [value]):
		var node := _resolve(plan, path, reference)
		if node == null:
			plan.lost.append("%s (%s names no node after the replacement)" % [label, reference])
			return
		if not _is_a(node, classes):
			plan.lost.append("%s (%s is not a %s)" % [label, reference, classes])
			return
		resolved.append(node)
	var ref := Ref.new()
	ref.target = target
	ref.property = info.name
	ref.previous = target.get(info.name)
	if is_array:
		# A copy of the current value keeps the property's array type.
		var typed: Array = (ref.previous as Array).duplicate() if ref.previous is Array else []
		typed.clear()
		typed.append_array(resolved)
		ref.value = typed
	else:
		ref.value = resolved[0]
	plan.refs.append(ref)


## The node a relative path from a node, at a path from the scene root, names once the replacement is
## made; null for an absolute path or one that leaves the scene.
func _resolve(plan: Plan, from: String, reference: NodePath) -> Node:
	if reference.is_absolute():
		return null
	var parts := Array(from.split("/")) if from != "." else []
	for part: String in str(reference).split("/"):
		if part == "..":
			if parts.is_empty():
				return null
			parts.pop_back()
		elif part != "." and not part.is_empty():
			parts.append(part)
	return plan.root if parts.is_empty() else _after(plan, "/".join(PackedStringArray(parts)))


## Whether a value fits a property of its type: same type, int and float, the string types, or an
## object of the property's class.
func _fits(info: Dictionary, value: Variant) -> bool:
	var type: int = info.type
	var kind := typeof(value)
	if type == TYPE_NIL or kind == type:
		return type != TYPE_OBJECT or value == null or _is_a(value, str(info.hint_string) if info.hint == PROPERTY_HINT_RESOURCE_TYPE else "")
	if type == TYPE_OBJECT:
		return value == null
	var numbers := [TYPE_INT, TYPE_FLOAT]
	var strings := [TYPE_STRING, TYPE_STRING_NAME]
	return (type in numbers and kind in numbers) or (type in strings and kind in strings)


## Whether an object is one of the comma-separated classes, engine or script, or any when there are none.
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


## Plans each connection the edited scene authored with an end among the instance's own nodes: the old
## one to undo, if it's made, and the new one, if both ends after the replacement have the signal and
## method; one that can't be made goes in lost.
func _plan_links(plan: Plan, state: SceneState) -> void:
	for index: int in state.get_connection_count():
		var source_path := _from_root(state.get_connection_source(index))
		var target_path := _from_root(state.get_connection_target(index))
		if not (_is_internal(plan, source_path) or _is_internal(plan, target_path)):
			continue
		var link := Link.new()
		link.signal_name = state.get_connection_signal(index)
		link.flags = state.get_connection_flags(index)
		var method := state.get_connection_method(index)
		var unbinds := state.get_connection_unbinds(index)
		var binds := state.get_connection_binds(index)
		var source_before := plan.root.get_node_or_null(NodePath(source_path))
		var target_before := plan.root.get_node_or_null(NodePath(target_path))
		if source_before != null and target_before != null:
			var before := _bound(Callable(target_before, method), unbinds, binds)
			if source_before.is_connected(link.signal_name, before):
				link.source_before = source_before
				link.callable_before = before
		var source := _after(plan, source_path)
		var target := _after(plan, target_path)
		var missing := _missing_end(source, link.signal_name, target, method)
		if not missing.is_empty():
			plan.lost.append("connection %s from %s to %s on %s (%s)" % [link.signal_name, source_path, method, target_path, missing])
		else:
			link.callable = _bound(Callable(target, method), unbinds, binds)
			if not source.is_connected(link.signal_name, link.callable):
				link.source = source
		if link.source != null or link.source_before != null:
			plan.links.append(link)


func _bound(callable: Callable, unbinds: int, binds: Array) -> Callable:
	return callable.unbind(unbinds) if unbinds > 0 else callable.bindv(binds)


## What a connection lacks after the replacement, or "" when both ends have the signal and method. A
## script that isn't a tool script runs as a placeholder in the editor, so its own lists are read too.
func _missing_end(source: Node, signal_name: StringName, target: Node, method: StringName) -> String:
	if source == null:
		return "no source node"
	if not _has(source, signal_name, true):
		return "no signal %s" % signal_name
	if target == null:
		return "no target node"
	if not _has(target, method, false):
		return "no method %s" % method
	return ""


func _has(node: Node, name: StringName, is_signal: bool) -> bool:
	if (node.has_signal(name) if is_signal else node.has_method(name)):
		return true
	var script := node.get_script() as Script
	while script != null:
		if is_signal and script.has_script_signal(name):
			return true
		if not is_signal and script.get_script_method_list().any(func(info: Dictionary) -> bool: return info.name == name):
			return true
		script = script.get_base_script()
	return false


## Swaps the fresh instance in as one undoable action: moves the added children, sets the node
## references, and moves the connections from the old nodes to the new.
func _commit(plan: Plan) -> void:
	var history := EditorInterface.get_editor_undo_redo()
	history.create_action("Replace Instance", UndoRedo.MERGE_DISABLE, plan.root)
	history.add_do_method(plan.parent, &"remove_child", plan.old)
	history.add_do_method(plan.parent, &"add_child", plan.fresh)
	history.add_do_method(plan.parent, &"move_child", plan.fresh, plan.index)
	history.add_do_method(plan.fresh, &"set_owner", plan.owner)
	# Undo steps run in the order they're added: the old node returns before its children do.
	history.add_undo_method(plan.parent, &"remove_child", plan.fresh)
	history.add_undo_method(plan.parent, &"add_child", plan.old)
	history.add_undo_method(plan.parent, &"move_child", plan.old, plan.index)
	history.add_undo_method(plan.old, &"set_owner", plan.owner)
	for move: Move in plan.moves:
		history.add_do_method(move.from, &"remove_child", move.node)
		history.add_do_method(move.to, &"add_child", move.node)
		history.add_undo_method(move.to, &"remove_child", move.node)
		history.add_undo_method(move.from, &"add_child", move.node)
		history.add_undo_method(move.from, &"move_child", move.node, move.index)
		for i: int in move.owned.size():
			history.add_do_method(move.owned[i], &"set_owner", move.owners_after[i])
			history.add_undo_method(move.owned[i], &"set_owner", move.owners_before[i])
	# Taking a node out of the tree drops the scene's editable mark on it, so both ways set it again.
	for path: NodePath in plan.editable:
		var node := plan.fresh.get_node_or_null(path)
		if node != null:
			history.add_do_method(plan.root, &"set_editable_instance", node, true)
		history.add_undo_method(plan.root, &"set_editable_instance", plan.old.get_node(path), true)
	for ref: Ref in plan.refs:
		history.add_do_property(ref.target, ref.property, ref.value)
		history.add_undo_property(ref.target, ref.property, ref.previous)
	for link: Link in plan.links:
		if link.source_before != null:
			history.add_do_method(link.source_before, &"disconnect", link.signal_name, link.callable_before)
		if link.source != null:
			history.add_do_method(link.source, &"connect", link.signal_name, link.callable, link.flags)
			history.add_undo_method(link.source, &"disconnect", link.signal_name, link.callable)
		if link.source_before != null:
			history.add_undo_method(link.source_before, &"connect", link.signal_name, link.callable_before, link.flags)
	history.add_do_reference(plan.fresh)
	history.add_undo_reference(plan.old)
	history.commit_action()


## What of the committed swap didn't take: undo-redo discards each step's result, so the tree is read back.
func _check(plan: Plan) -> Array[String]:
	var problems: Array[String] = []
	if plan.fresh.get_parent() != plan.parent or plan.fresh.get_index() != plan.index or plan.fresh.owner != plan.owner:
		problems.append("the new instance isn't in the old one's place")
	if plan.old.is_inside_tree():
		problems.append("the old instance is still in the scene")
	for move: Move in plan.moves:
		if move.node.get_parent() != move.to or move.node.name != move.name:
			problems.append("%s didn't move to %s" % [move.name, plan.root.get_path_to(move.to)])
		for i: int in move.owned.size():
			if move.owned[i].owner != move.owners_after[i]:
				problems.append("%s lost its owner" % plan.root.get_path_to(move.owned[i]))
	for ref: Ref in plan.refs:
		if ref.target.get(ref.property) != ref.value:
			problems.append("%s:%s wasn't set" % [plan.root.get_path_to(ref.target), ref.property])
	for link: Link in plan.links:
		if link.source != null and not link.source.is_connected(link.signal_name, link.callable):
			problems.append("%s.%s wasn't connected" % [plan.root.get_path_to(link.source), link.signal_name])
		if link.source_before != null and link.source_before.is_connected(link.signal_name, link.callable_before):
			problems.append("the old %s connection wasn't removed" % link.signal_name)
	return problems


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
