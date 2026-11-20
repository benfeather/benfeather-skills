extends "case.gd"
## A replacement that moves an added child under the fresh instance: the NodePaths to it, from it and
## into its subtree, in each kind of property, name the same nodes after, or are listed in lost.
## level.tscn instances gun_a.tscn, whose Inner holds the added child; gun_b.tscn has no Inner, so
## the child moves to the instance root, and gun_c.tscn has one, so it stays where it was.

const GodotDevPlan := preload("res://addons/godot_dev_mcp/plan.gd")
const GodotDevReplacePlan := preload("res://addons/godot_dev_mcp/replace_plan.gd")
const GodotDevReplaceSteps := preload("res://addons/godot_dev_mcp/replace_steps.gd")
const GodotDevTransaction := preload("res://addons/godot_dev_mcp/transaction.gd")
const FIXTURES := "res://tests/fixtures/"
const LEVEL := FIXTURES + "level.tscn"

var _root: Node
var _plan: GodotDevPlan
var _transaction: GodotDevTransaction


func finish() -> void:
	if _plan != null:
		for node: Node in [_plan.old, _plan.fresh]:
			if is_instance_valid(node) and not node.is_inside_tree():
				node.free()
	if is_instance_valid(_root):
		_root.free()


func test_paths_from_a_moved_child_and_its_subtree_name_the_same_nodes() -> void:
	_replace("gun_b.tscn")
	var added := _node("Gun/Added")
	var deep := _node("Gun/Added/Deep")
	check(_names(added, added.path, _node("Out")), "Added.path names Out")
	check(_names(added, added.paths[0], deep), "Added.paths[0] names its own Deep")
	check(_names(added, added.paths[1], _plan.fresh), "Added.paths[1] names the new instance")
	check(_names(deep, deep.path, _node("Out")), "Deep.path names Out")


func test_paths_to_a_moved_child_and_into_its_subtree_name_the_same_nodes() -> void:
	_replace("gun_b.tscn")
	var out := _node("Out")
	check(_names(out, out.path, _node("Gun/Added")), "Out.path names Added")
	check(_names(out, out.paths[0], _node("Gun/Added/Deep")), "Out.paths[0] names Deep")


func test_an_instance_node_path_to_a_moved_child_names_it() -> void:
	_replace("gun_b.tscn")
	var gun := _plan.fresh
	check(_names(gun, gun.get(&"path"), _node("Gun/Added")), "the new Gun's path names Added")


func test_connections_to_and_from_a_moved_subtree_hold() -> void:
	_replace("gun_b.tscn")
	var out := _node("Out")
	var added := _node("Gun/Added")
	var deep := _node("Gun/Added/Deep")
	check(out.is_connected(&"poked", Callable(added, &"_on_poked")), "Out to Added holds")
	check(deep.is_connected(&"poked", Callable(out, &"_on_poked")), "Deep to Out holds")


func test_a_path_to_a_node_gone_after_the_replacement_is_lost_and_kept() -> void:
	_replace("gun_b.tscn")
	var out := _node("Out")
	check(out.paths[1] == NodePath("../Gun/Inner"), "Out.paths[1] stays as stored")
	check(_lost_names("Out:paths"), "lost names Out:paths: %s" % [_plan.lost])


func test_paths_in_untyped_arrays_dictionaries_and_metadata_name_the_same_nodes() -> void:
	_replace("gun_b.tscn")
	var out := _node("Out")
	var added := _node("Gun/Added")
	var deep := _node("Gun/Added/Deep")
	check(_names(out, out.untyped[0], added), "Out.untyped[0] names Added")
	check(out.untyped[1] == 3, "Out.untyped[1] keeps its number")
	check(_names(out, out.table["to"], deep), "Out.table.to names Deep")
	check(_names(out, out.typed_table["to"], added), "Out.typed_table.to names Added")
	check(_names(out, out.get_meta(&"link"), added), "Out's link metadata names Added")


func test_a_dictionary_key_naming_a_moved_child_is_lost() -> void:
	_replace("gun_b.tscn")
	check(_lost_names("Out:table"), "lost names Out:table: %s" % [_plan.lost])


func test_a_child_that_keeps_its_place_keeps_its_paths_as_stored() -> void:
	_replace("gun_c.tscn")
	var out := _node("Out")
	var added := _node("Gun/Inner/Added")
	check(out.path == NodePath("../Gun/Inner/Added"), "Out.path is unchanged: %s" % out.path)
	check(added.path == NodePath("../../../Out"), "Added.path is unchanged: %s" % added.path)
	check(_plan.fresh.get(&"path") == NodePath("Inner/Added"), "the new Gun's path is unchanged")


func test_undo_restores_the_paths() -> void:
	_replace("gun_b.tscn")
	var out := _node("Out")
	check(out.path != NodePath("../Gun/Inner/Added"), "the replacement rewrote Out.path")
	_transaction.compensate()
	var added := _node("Gun/Inner/Added")
	check(out.path == NodePath("../Gun/Inner/Added"), "Out.path is restored: %s" % out.path)
	check(added.paths[1] == NodePath("../.."), "Added.paths[1] is restored")
	check(_names(out, out.get_meta(&"link"), added), "Out's link metadata names Added again")


## Opens level.tscn as the edited scene and replaces its Gun with the fixture named, recording a
## failure when the replacement is refused or a step fails.
func _replace(new_scene: String) -> void:
	_root = (load(LEVEL) as PackedScene).instantiate(PackedScene.GEN_EDIT_STATE_MAIN)
	_root.scene_file_path = LEVEL
	tree.root.add_child(_root)
	_plan = GodotDevPlan.new()
	_plan.root = _root
	_plan.new_scene = FIXTURES + new_scene
	_plan.old = _root.get_node("Gun")
	var refusal := GodotDevReplacePlan.instantiate(LEVEL, "Gun", _plan)
	if refusal.is_empty():
		refusal = GodotDevReplacePlan.plan_swap(_plan)
	check(refusal.is_empty(), "the replacement isn't refused: %s" % [refusal])
	if refusal.is_empty():
		_transaction = GodotDevReplaceSteps.transaction_of(_plan)
		var problems := _transaction.apply()
		check(problems.is_empty(), "each step applies: %s" % [problems])


## The edited scene's node at a path from its root.
func _node(path: String) -> Node:
	return _root.get_node(path)


## Whether a stored path, read from a node, names the node expected.
func _names(from: Node, path: Variant, expected: Node) -> bool:
	return path is NodePath and from.get_node_or_null(path as NodePath) == expected


## Whether a line of lost starts with the property label given.
func _lost_names(label: String) -> bool:
	return _plan.lost.any(func(line: String) -> bool: return line.begins_with(label))
