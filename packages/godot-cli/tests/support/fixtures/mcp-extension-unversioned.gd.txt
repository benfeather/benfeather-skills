@tool
class_name GodotDevMcpExtension
extends MCPToolkitExtension
## godot-dev's tools for the godot-mcp-toolkit editor bridge. godot-dev copies this file into a project
## as addons/godot_dev_mcp/godot_dev_mcp_extension.gd; the toolkit discovers it by its base class.
##
## godot_dev_editor.replace_instance makes an instanced node in the edited scene instance another scene, as
## the editor's Replace with Branch Scene does, keeping what the new scene can take: name, index,
## owner, groups, the instance root's transform, property overrides and editable children at paths
## the new scene also has, children added under the instance, and persistent signal connections.
## It leaves the scene unsaved: an await here would be cancelled when the toolkit's extension watcher
## reloads this script during a save, so godot-dev saves with editor_save_scene next.

const _TRANSFORM_PROPERTIES: Array[StringName] = [
	&"transform", &"position", &"rotation", &"scale", &"skew", &"size",
]


func register(registry: MCPToolkitCommandRegistry, _server: Node) -> void:
	var options := MCPToolkitExtensionOptions.new(
		"Replace the scene an instanced node of the edited scene instances, in place; save it with editor_save_scene after.",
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


func _replace_instance(params: Dictionary) -> Dictionary:
	var scene := str(params.get("scene", ""))
	var new_scene := str(params.get("new_scene", ""))
	var root := EditorInterface.get_edited_scene_root()
	if root == null or root.scene_file_path != scene:
		return MCPToolkitError.fail("NO_SCENE", "%s is not the edited scene; open it first." % scene)
	var old := root.get_node_or_null(NodePath(str(params.get("node_path", ""))))
	if old == null or old == root or old.scene_file_path.is_empty():
		return MCPToolkitError.fail("NOT_FOUND", "%s names no instanced node below the root." % params.get("node_path"))
	var packed := ResourceLoader.load(new_scene) as PackedScene
	if packed == null:
		return MCPToolkitError.fail("NOT_FOUND", "%s is not a scene." % new_scene)
	var old_scene := old.scene_file_path
	var old_packed := ResourceLoader.load(old_scene) as PackedScene
	if old_packed == null:
		return MCPToolkitError.fail("NOT_FOUND", "%s, which the node instances, is not a scene." % old_scene)
	var fresh_old := old_packed.instantiate(PackedScene.GEN_EDIT_STATE_INSTANCE)
	var replacement := packed.instantiate(PackedScene.GEN_EDIT_STATE_INSTANCE)
	var lost: Array[String] = []
	var connections := _scene_connections(root, old, fresh_old)
	var added := _added_children(old, fresh_old)
	# Taking the instance out of the tree clears the owner of each node the scene added under it.
	var adopted := _owned(root, added)
	var editable := _editable_paths(root, old)

	var parent := old.get_parent()
	var index := old.get_index()
	parent.remove_child(old)
	replacement.name = old.name
	parent.add_child(replacement)
	parent.move_child(replacement, index)
	replacement.owner = root
	_keep_overrides(old, fresh_old, replacement, lost)
	_keep_groups(old, fresh_old, replacement)
	for path: NodePath in editable:
		var node := replacement.get_node_or_null(path)
		if node == null:
			lost.append("editable children of %s" % path)
		else:
			root.set_editable_instance(node, true)
	_move_added(old, added, replacement, lost)
	for node: Node in adopted:
		node.owner = root
	_reconnect(replacement, connections, lost)
	# Earlier undo steps may name the freed node, so the scene's history goes with it.
	var history := EditorInterface.get_editor_undo_redo()
	history.clear_history(history.get_object_history_id(root))
	old.free()
	fresh_old.free()
	return MCPToolkitSuccess.ok({
		"node": str(root.get_path_to(replacement)),
		"previous": old_scene,
		"instance": new_scene,
		"lost": lost,
		"undo_history_cleared": true,
	})


## Copies each stored property whose value on the old instance differs from its scene's own, to the
## node at the same path in the replacement; the root's transform is copied either way.
func _keep_overrides(old: Node, fresh_old: Node, replacement: Node, lost: Array[String]) -> void:
	for node: Node in _subtree(old):
		var path := old.get_path_to(node)
		var fresh := fresh_old.get_node_or_null(path)
		if fresh == null:
			continue
		var target := replacement.get_node_or_null(path)
		for property: Dictionary in node.get_property_list():
			var name: StringName = property["name"]
			if not (int(property["usage"]) & PROPERTY_USAGE_STORAGE) or name == &"script":
				continue
			var value: Variant = node.get(name)
			var kept_anyway := node == old and name in _TRANSFORM_PROPERTIES
			if not kept_anyway and _same(value, fresh.get(name)):
				continue
			if target != null and name in target:
				target.set(name, value)
			elif not kept_anyway:
				lost.append("%s:%s" % [path, name])


func _same(a: Variant, b: Variant) -> bool:
	return typeof(a) == typeof(b) and a == b


## Adds the groups the edited scene gave instance nodes, beyond those their own scene has.
func _keep_groups(old: Node, fresh_old: Node, replacement: Node) -> void:
	for node: Node in _subtree(old):
		var path := old.get_path_to(node)
		var fresh := fresh_old.get_node_or_null(path)
		var target := replacement.get_node_or_null(path)
		if fresh == null or target == null:
			continue
		for group: StringName in node.get_groups():
			if not fresh.is_in_group(group):
				target.add_to_group(group, true)


## The instance nodes the edited scene opened as editable children, by path from the instance root.
func _editable_paths(root: Node, old: Node) -> Array[NodePath]:
	var paths: Array[NodePath] = []
	for node: Node in _subtree(old):
		if root.is_editable_instance(node):
			paths.append(old.get_path_to(node))
	return paths


## The edited scene's own nodes under the instance: the topmost not in the instance's scene.
func _added_children(old: Node, fresh_old: Node) -> Array[Node]:
	var added: Array[Node] = []
	for node: Node in _subtree(old):
		if node == old:
			continue
		var path := old.get_path_to(node)
		var parent_path := old.get_path_to(node.get_parent())
		if fresh_old.get_node_or_null(path) == null and fresh_old.get_node_or_null(parent_path) != null:
			added.append(node)
	return added


## Moves each added child to the node at its parent's path in the replacement, or its root if none.
func _owned(root: Node, added: Array[Node]) -> Array[Node]:
	var owned: Array[Node] = []
	for child: Node in added:
		for node: Node in _subtree(child):
			if node.owner == root:
				owned.append(node)
	return owned


func _move_added(old: Node, added: Array[Node], replacement: Node, lost: Array[String]) -> void:
	for child: Node in added:
		var parent_path := old.get_path_to(child.get_parent())
		var target := replacement.get_node_or_null(parent_path)
		if target == null:
			target = replacement
			lost.append("%s's parent %s (moved to the instance root)" % [child.name, parent_path])
		child.get_parent().remove_child(child)
		target.add_child(child)


## The persistent connections to or from the instance's nodes that its own scene doesn't make, each
## as {source, signal, target, method, binds, flags}, with nodes inside the instance as NodePaths
## from its root and those outside as the nodes themselves.
func _scene_connections(root: Node, old: Node, fresh_old: Node) -> Array[Dictionary]:
	var internal := {}
	for node: Node in _subtree(fresh_old):
		for connection: Dictionary in _outgoing(node):
			internal[_key(fresh_old, connection)] = true
	var found: Array[Dictionary] = []
	var seen := {}
	for node: Node in _subtree(old):
		for connection: Dictionary in _outgoing(node) + node.get_incoming_connections():
			var key := _key(old, connection)
			if internal.has(key) or seen.has(key) or not (int(connection["flags"]) & CONNECT_PERSIST):
				continue
			seen[key] = true
			var callable: Callable = connection["callable"]
			var signal_value: Signal = connection["signal"]
			found.append({
				"source": _endpoint(old, signal_value.get_object() as Node),
				"signal": signal_value.get_name(),
				"target": _endpoint(old, callable.get_object() as Node),
				"method": callable.get_method(),
				"binds": callable.get_bound_arguments(),
				"flags": connection["flags"],
			})
	return found


func _outgoing(node: Node) -> Array[Dictionary]:
	var connections: Array[Dictionary] = []
	for info: Dictionary in node.get_signal_list():
		connections.append_array(node.get_signal_connection_list(info["name"]))
	return connections


func _key(instance: Node, connection: Dictionary) -> String:
	var signal_value: Signal = connection["signal"]
	var callable: Callable = connection["callable"]
	return "%s|%s|%s|%s" % [
		_label(instance, signal_value.get_object() as Node), signal_value.get_name(),
		_label(instance, callable.get_object() as Node), callable.get_method(),
	]


func _label(instance: Node, node: Node) -> String:
	if node == null:
		return "<object>"
	return str(instance.get_path_to(node)) if instance == node or instance.is_ancestor_of(node) else "@%d" % node.get_instance_id()


func _endpoint(old: Node, node: Node) -> Variant:
	if node != null and (node == old or old.is_ancestor_of(node)):
		return old.get_path_to(node)
	return node


func _reconnect(replacement: Node, connections: Array[Dictionary], lost: Array[String]) -> void:
	for connection: Dictionary in connections:
		var source := _resolve(replacement, connection["source"])
		var target := _resolve(replacement, connection["target"])
		var description := "%s.%s -> %s" % [connection["source"], connection["signal"], connection["method"]]
		if source == null or target == null:
			lost.append("connection %s" % description)
			continue
		var callable := Callable(target, connection["method"]).bindv(connection["binds"])
		if not source.is_connected(connection["signal"], callable):
			source.connect(connection["signal"], callable, connection["flags"])



func _resolve(replacement: Node, endpoint: Variant) -> Node:
	if endpoint is NodePath:
		return replacement.get_node_or_null(endpoint)
	return endpoint as Node


## The node and every descendant, internal ones included.
func _subtree(node: Node) -> Array[Node]:
	var nodes: Array[Node] = [node]
	for child: Node in node.get_children(true):
		nodes.append_array(_subtree(child))
	return nodes
