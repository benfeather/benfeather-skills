@tool
extends RefCounted
## What the edited scene stores on the instance's nodes and on the nodes that point into it: values
## copied to the fresh instance, node references planned against the final tree, and NodePaths
## rewritten for it where the node they name, or the node holding them, moves.

const GodotDevNodeRef := preload("node_ref.gd")
const GodotDevPathRewrite := preload("path_rewrite.gd")
const GodotDevPlan := preload("plan.gd")
const GodotDevScenePaths := preload("scene_paths.gd")


## Copies what the edited scene stores for the instance's own nodes to the same paths in the fresh
## instance, and plans the node references the nodes that stay hold into the instance.
static func keep_overrides(plan: GodotDevPlan, state: SceneState) -> void:
	for index: int in state.get_node_count():
		var path := GodotDevScenePaths.from_root(state.get_node_path(index))
		if plan.is_internal(path):
			_keep_node(plan, state, index, path)
		else:
			_retarget(plan, state, index, path)


## Copies one internal node's properties and groups to its counterpart; a value the property can't
## hold goes in lost, and a node reference is planned as a GodotDevNodeRef.
static func _keep_node(plan: GodotDevPlan, state: SceneState, index: int, path: String) -> void:
	var target := plan.fresh.get_node_or_null(plan.inner(path))
	for property: int in state.get_node_property_count(index):
		var name := state.get_node_property_name(index, property)
		var value: Variant = state.get_node_property_value(index, property)
		var info := _property(target, name)
		if info == null:
			plan.lost.append("%s:%s" % [path, name])
		elif _holds_nodes(info, value):
			_plan_ref(plan, GodotDevHolder.of(target, path, info), value)
		else:
			_copy_value(plan, GodotDevHolder.of(target, path, info), value)
	for group: String in state.get_node_groups(index):
		if target == null:
			plan.lost.append("%s group %s" % [path, group])
		else:
			target.add_to_group(group, true)


## Sets a stored value on the fresh instance's node with its NodePaths rewritten for the
## replacement; a value the property can't hold goes in lost.
static func _copy_value(plan: GodotDevPlan, holder: GodotDevHolder, value: Variant) -> void:
	if not _fits(holder.info, value):
		var kinds := [type_string(holder.info.type), type_string(typeof(value))]
		plan.lost.append("%s (a %s can't hold %s)" % [holder.label(), kinds[0], kinds[1]])
		return
	holder.node.set(
		holder.info.name, GodotDevPathRewrite.rewrite(plan, holder.path, holder.label(), value)
	)


## Plans the node references a node that stays stores into the instance, which would still hold the
## old nodes once those leave the scene, and its NodePaths whose node or holder moves.
static func _retarget(plan: GodotDevPlan, state: SceneState, index: int, path: String) -> void:
	var node := plan.root.get_node_or_null(NodePath(path))
	if node == null:
		return
	for property: int in state.get_node_property_count(index):
		var value: Variant = state.get_node_property_value(index, property)
		var info := _property(node, state.get_node_property_name(index, property))
		if info == null:
			continue
		if _holds_nodes(info, value):
			if _names_instance(plan, path, value):
				_plan_ref(plan, GodotDevHolder.of(node, path, info), value)
		elif GodotDevPathRewrite.moves(plan, path, value):
			_plan_paths(plan, GodotDevHolder.of(node, path, info))


## Whether a stored reference, or an item of one, names the instance or one of its own nodes.
static func _names_instance(plan: GodotDevPlan, from: String, value: Variant) -> bool:
	for item: Variant in value as Array if value is Array else [value]:
		if item is NodePath and plan.is_internal(GodotDevScenePaths.resolve(from, item)):
			return true
	return false


## The node's property, null when the node or the property is missing; a property only `in` the
## node, such as metadata, reads as a Variant.
static func _property(node: Node, name: StringName) -> GodotDevPropertyInfo:
	if node == null:
		return null
	for info: Dictionary in node.get_property_list():
		if StringName(str(info.get("name", ""))) == name:
			return GodotDevPropertyInfo.of(info)
	return GodotDevPropertyInfo.of({"name": name}) if name in node else null


## Whether a stored value is a node reference a scene keeps as a path: a NodePath for an object
## property, or an array of them, with null slots, for an array of objects.
static func _holds_nodes(info: GodotDevPropertyInfo, value: Variant) -> bool:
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


## Plans a node that stays setting its NodePaths as rewritten for the replacement, when any changes.
static func _plan_paths(plan: GodotDevPlan, holder: GodotDevHolder) -> void:
	var current: Variant = holder.node.get(holder.info.name)
	var remapped: Variant = GodotDevPathRewrite.rewrite(plan, holder.path, holder.label(), current)
	if remapped == current:
		return
	var ref := GodotDevNodeRef.new()
	ref.target = holder.node
	ref.property = holder.info.name
	ref.previous = current
	ref.value = remapped
	plan.refs.append(ref)


## Plans a node reference: resolves each path from the node's place before the replacement to the
## node standing there after, keeping null slots; one it can't resolve or that isn't of the
## property's class becomes null and goes in lost.
static func _plan_ref(plan: GodotDevPlan, holder: GodotDevHolder, value: Variant) -> void:
	var is_array := holder.info.type == TYPE_ARRAY
	var resolved: Array[Node] = []
	for item: Variant in value as Array if is_array else [value]:
		resolved.append(_resolve_ref(plan, holder, item))
	var ref := GodotDevNodeRef.new()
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
static func _resolve_ref(plan: GodotDevPlan, holder: GodotDevHolder, item: Variant) -> Node:
	var reference: NodePath = item if item is NodePath else NodePath()
	if reference.is_empty():
		return null
	var hint := holder.info.hint_string
	var classes := hint.get_slice(":", 1) if holder.info.type == TYPE_ARRAY else hint
	var node := plan.node_after(GodotDevScenePaths.resolve(holder.path, reference))
	if node == null:
		plan.lost.append("%s (%s names no node after the replacement)" % [holder.label(), item])
	elif not _is_a(node, classes):
		plan.lost.append("%s (%s is not a %s)" % [holder.label(), item, classes])
		node = null
	return node


## Whether a value fits a property of its type: same type, int and float, the string types, or an
## object of the property's class.
static func _fits(info: GodotDevPropertyInfo, value: Variant) -> bool:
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
static func _is_a(object: Object, classes: String) -> bool:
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


## A property of a node that stores references to nodes, at the node's path from the root before the
## replacement.
class GodotDevHolder:
	## The node holding the property.
	var node: Node
	## The node's path from the scene root before the replacement, which its stored paths start from.
	var path: String
	## The property.
	var info: GodotDevPropertyInfo

	## A holder of the node's property, at the path given.
	static func of(
		holder_node: Node, holder_path: String, property: GodotDevPropertyInfo
	) -> GodotDevHolder:
		var holder := GodotDevHolder.new()
		holder.node = holder_node
		holder.path = holder_path
		holder.info = property
		return holder

	## The property as lost names it.
	func label() -> String:
		return "%s:%s" % [path, info.name]


## A property as the node's property list describes it.
class GodotDevPropertyInfo:
	## The property's name.
	var name: StringName
	## Its Variant type, TYPE_NIL for one only `in` the node.
	var type: int
	## Its PropertyHint.
	var hint: int
	## The hint's string, such as an array's item type or an object's classes.
	var hint_string: String

	## The property a property-list entry describes.
	static func of(info: Dictionary) -> GodotDevPropertyInfo:
		var property := GodotDevPropertyInfo.new()
		property.name = StringName(str(info.get("name", "")))
		property.type = int(info.get("type", TYPE_NIL))
		property.hint = int(info.get("hint", PROPERTY_HINT_NONE))
		property.hint_string = str(info.get("hint_string", ""))
		return property
