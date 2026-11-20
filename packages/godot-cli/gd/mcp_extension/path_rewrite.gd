@tool
extends RefCounted
## NodePaths a scene stores, rewritten for a replacement: each names the same node from its holder's
## place after the swap, as an added child's subtree moves under the fresh instance. Lost names what
## can't be.

const GodotDevPlan := preload("plan.gd")
const GodotDevScenePaths := preload("scene_paths.gd")


## Whether a stored value's NodePaths may need rewriting: it holds some, and one names the
## instance, one of its own nodes or a node the replacement moves, or the node holding them moves.
static func moves(plan: GodotDevPlan, from: String, value: Variant) -> bool:
	var paths := _node_paths(value)
	if not paths.is_empty() and plan.is_added(from):
		return true
	return paths.any(func(item: NodePath) -> bool: return _names_moved(plan, from, item))


## Whether a path from a node, at a path from the root, names a node the replacement replaces or
## moves.
static func _names_moved(plan: GodotDevPlan, from: String, item: NodePath) -> bool:
	var at := GodotDevScenePaths.resolve(from, item)
	return plan.is_internal(at) or plan.is_added(at)


## The NodePaths a stored value holds: itself, or the items, keys and values of its arrays and
## dictionaries, however deep.
static func _node_paths(value: Variant) -> Array[NodePath]:
	var found: Array[NodePath] = []
	if value is NodePath:
		found.append(value)
	elif value is Array:
		for item: Variant in value as Array:
			found.append_array(_node_paths(item))
	elif value is Dictionary:
		var table := value as Dictionary
		for key: Variant in table:
			found.append_array(_node_paths(key))
			found.append_array(_node_paths(table[key]))
	return found


## A stored value as it must read once the replacement is made: each NodePath in it, alone or in
## an array or a dictionary's values however deep, rewritten (_remap_path), in copies that keep the
## containers' types.
static func rewrite(plan: GodotDevPlan, at: String, label: String, value: Variant) -> Variant:
	if value is NodePath:
		return _remap_path(plan, at, label, value)
	if value is Array:
		var items: Array = (value as Array).duplicate()
		for index: int in items.size():
			items[index] = rewrite(plan, at, label, items[index])
		return items
	if value is Dictionary:
		return _remap_table(plan, at, label, value)
	return value


## A dictionary with its values rewritten (rewrite). A key stays as stored, so one that names a
## node the replacement replaces or moves goes in lost.
static func _remap_table(
	plan: GodotDevPlan, at: String, label: String, value: Dictionary
) -> Dictionary:
	var table := value.duplicate()
	for key: Variant in value:
		if key is NodePath and _names_moved(plan, at, key):
			plan.lost.append("%s (the key %s isn't rewritten)" % [label, key])
		table[key] = rewrite(plan, at, label, value[key])
	return table


## One stored path rewritten so it names the same node from its holder's place after the
## replacement, the holder at the path from the root given. One that names no node after goes in
## lost, labelled, and stays as stored, as do an absolute path and one that leaves the scene.
static func _remap_path(
	plan: GodotDevPlan, at: String, label: String, reference: NodePath
) -> NodePath:
	var resolved := "" if reference.is_empty() else GodotDevScenePaths.resolve(at, reference)
	if resolved.is_empty():
		return reference
	var to := plan.path_after(resolved)
	if to.is_empty():
		plan.lost.append("%s (%s names no node after the replacement)" % [label, reference])
		return reference
	var from := plan.path_after(at)
	if GodotDevScenePaths.resolve(from, reference) == to:
		return reference
	return GodotDevScenePaths.relative(from, to, reference)
