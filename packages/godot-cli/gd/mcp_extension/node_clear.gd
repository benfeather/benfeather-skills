@tool
extends RefCounted
## godot_cli_editor.clear_property: clears an Object-typed property of a node in the edited scene to
## null, as the inspector's Clear does. The toolkit's node_set_property refuses null there: Godot
## reads a cleared Object property back as a null Object, not Nil, which its set check
## (property_set_check.gd, describe_set_drop) takes for a dropped value. Upstream issue:
## https://github.com/NPGameDev/godot-mcp-toolkit/issues/156, its fix:
## https://github.com/NPGameDev/godot-mcp-toolkit/pull/157. Once the pinned toolkit release has the
## fix, remove this command and its route.


## Clears the property params names on the node it names under root, the edited scene's root, then
## has record (node, property, previous value) make it undoable. Answers the toolkit's success with
## the value it replaced, or its failure with nothing changed.
static func clear(root: Node, params: Dictionary, record: Callable) -> Dictionary:
	if root == null:
		return MCPToolkitError.fail("NO_SCENE", "No scene is open in the editor.")
	var node_path := str(params.get("node_path", ""))
	var property := str(params.get("property", ""))
	var node := root.get_node_or_null(NodePath(node_path))
	if node == null:
		return MCPToolkitError.fail("NOT_FOUND", "No node at %s in the edited scene." % node_path)
	var held := _declared_type(node, property)
	if held == -1:
		var missing := "%s (%s) has no property %s." % [node_path, node.get_class(), property]
		return MCPToolkitError.fail("PROPERTY_NOT_FOUND", missing)
	if held != TYPE_OBJECT and held != TYPE_NIL:
		var message := (
			"%s.%s holds a %s, which null doesn't clear; null clears only an Object property."
			% [node_path, property, type_string(held)]
		)
		return MCPToolkitError.fail("INVALID_VALUE", message)
	var previous: Variant = node.get(property)
	node.set(property, null)
	if node.get(property) != null:
		node.set(property, previous)
		var kept := "%s.%s kept its value: its setter refused null." % [node_path, property]
		return MCPToolkitError.fail("SET_FAILED", kept)
	record.call(node, property, previous)
	return MCPToolkitSuccess.ok(
		{"node": node_path, "property": property, "previous": _named(previous)}
	)


## Records a clear that already happened in the editor's history, so Undo restores previous.
static func record_in_editor(node: Node, property: String, previous: Variant) -> void:
	var history := EditorInterface.get_editor_undo_redo()
	history.create_action("Clear %s" % property, UndoRedo.MERGE_DISABLE, node)
	history.add_do_property(node, property, null)
	history.add_undo_property(node, property, previous)
	if previous is Object:
		history.add_undo_reference(previous)
	history.commit_action(false)


## The Variant type the node declares for property (TYPE_NIL for an untyped script variable), or
## -1 when it has none; a category or group heading is no property.
static func _declared_type(node: Node, property: String) -> int:
	for entry: Dictionary in node.get_property_list():
		var type: int = entry["type"]
		var is_heading: bool = (
			type == TYPE_NIL and not entry["usage"] & PROPERTY_USAGE_NIL_IS_VARIANT
		)
		if entry["name"] == property and not is_heading:
			return type
	return -1


## A cleared value as the answer names it: a saved resource's path, else its class, else null.
static func _named(value: Variant) -> Variant:
	if value is Resource and not (value as Resource).resource_path.is_empty():
		return (value as Resource).resource_path
	if value is Object:
		return (value as Object).get_class()
	return null
