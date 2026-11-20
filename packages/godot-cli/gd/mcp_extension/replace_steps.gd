@tool
extends RefCounted
## A planned replacement as a transaction: the instance, each added child with its owners, the
## editable marks, the node references and the connections, each a step checked as it's applied;
## and the scene as a snapshot to tell whether undoing them restored it.

const GodotDevConnections := preload("connections.gd")
const GodotDevLink := preload("link.gd")
const GodotDevMove := preload("move.gd")
const GodotDevNodeRef := preload("node_ref.gd")
const GodotDevPlan := preload("plan.gd")
const GodotDevScenePaths := preload("scene_paths.gd")
const GodotDevTransaction := preload("transaction.gd")


## The swap as a transaction, each step checked as it's applied.
static func transaction_of(plan: GodotDevPlan) -> GodotDevTransaction:
	var transaction := GodotDevTransaction.new()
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
	for move: GodotDevMove in plan.moves:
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
	for ref: GodotDevNodeRef in plan.refs:
		transaction.forward(ref.target, &"set", [ref.property, ref.value])
		transaction.back(ref.target, &"set", [ref.property, ref.previous])
	transaction.step(func() -> Array[String]: return _check_links(plan))
	for link: GodotDevLink in plan.links:
		_link_step(transaction, link)
	return transaction


## The scene as sorted lines to compare before and after: each node's identity, place, owner,
## instance and editable mark, each connection into it, and the node references the plan sets on
## nodes that stay. Sorted, as reconnecting reorders a node's connections without changing them.
static func snapshot(plan: GodotDevPlan) -> PackedStringArray:
	var lines := PackedStringArray()
	for node: Node in GodotDevScenePaths.subtree(plan.root):
		var owner_id := node.owner.get_instance_id() if node.owner != null else 0
		# The root asked about itself logs an engine error, as it is no ancestor of itself.
		var is_editable := node != plan.root and plan.root.is_editable_instance(node)
		var fields := [
			node.get_instance_id(),
			plan.root.get_path_to(node),
			owner_id,
			node.get_index(),
			node.scene_file_path,
			is_editable,
		]
		lines.append("%d %s %d %d %s %s" % fields)
		for connection: Dictionary in node.get_incoming_connections():
			lines.append(GodotDevConnections.line(connection))
	for ref: GodotDevNodeRef in plan.refs:
		if ref.target.is_inside_tree():
			var value: Variant = ref.target.get(ref.property)
			lines.append("%d:%s=%s" % [ref.target.get_instance_id(), ref.property, value])
	lines.sort()
	return lines


static func _move_step(transaction: GodotDevTransaction, move: GodotDevMove, root: Node) -> void:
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


static func _link_step(transaction: GodotDevTransaction, link: GodotDevLink) -> void:
	if link.source_before != null:
		transaction.forward(link.source_before, &"disconnect", [link.signal_name, link.before])
	if link.source != null:
		transaction.forward(link.source, &"connect", [link.signal_name, link.callable, link.flags])
		transaction.back(link.source, &"disconnect", [link.signal_name, link.callable])
	if link.source_before != null:
		transaction.back(
			link.source_before, &"connect", [link.signal_name, link.before, link.flags]
		)


static func _check_swap(plan: GodotDevPlan) -> Array[String]:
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


static func _check_move(move: GodotDevMove) -> Array[String]:
	var problems: Array[String] = []
	if move.node.get_parent() != move.to or move.node.name != move.name:
		problems.append("%s didn't move" % move.name)
	for i: int in move.owned.size():
		if move.owners_after[i] != null and move.owned[i].owner != move.owners_after[i]:
			problems.append("%s didn't keep its owner" % move.owned[i].name)
	return problems


static func _check_editable(plan: GodotDevPlan) -> Array[String]:
	var problems: Array[String] = []
	for path: NodePath in plan.editable:
		var node := plan.fresh.get_node_or_null(path)
		if node != null and not plan.root.is_editable_instance(node):
			problems.append("%s isn't editable" % path)
	return problems


static func _check_refs(plan: GodotDevPlan) -> Array[String]:
	var problems: Array[String] = []
	for ref: GodotDevNodeRef in plan.refs:
		if ref.target.get(ref.property) != ref.value:
			problems.append("%s:%s wasn't set" % [plan.root.get_path_to(ref.target), ref.property])
	return problems


static func _check_links(plan: GodotDevPlan) -> Array[String]:
	var problems: Array[String] = []
	for link: GodotDevLink in plan.links:
		if (
			link.source != null
			and not GodotDevConnections.made(link.source, link, link.target).is_valid()
		):
			problems.append("%s wasn't made" % link.label)
		if (
			link.source_before != null
			and link.source_before.is_connected(link.signal_name, link.before)
		):
			problems.append("the old %s wasn't removed" % link.label)
	return problems
