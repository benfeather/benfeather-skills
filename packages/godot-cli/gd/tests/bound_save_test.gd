extends "case.gd"
## The route's save: it counts only a save it can prove wrote the replacement, and refuses one the
## edited scene no longer holds. saved.tscn instances gun_b.tscn at Gun, as a written replacement
## of gun_a.tscn leaves it.

const GodotDevBoundSave := preload("res://addons/godot_dev_mcp/bound_save.gd")
const GodotDevSaveProof := preload("res://addons/godot_dev_mcp/save_proof.gd")
const FIXTURES := "res://tests/fixtures/"
const SAVED := FIXTURES + "saved.tscn"
const GUN_A := FIXTURES + "gun_a.tscn"
const GUN_B := FIXTURES + "gun_b.tscn"

var _made: Array[Node] = []


func finish() -> void:
	for node: Node in _made:
		if is_instance_valid(node):
			node.free()


func test_a_resave_of_the_same_bytes_counts_as_saved() -> void:
	var gun := _edited(SAVED, GUN_B)
	var proof := _proof(false, true)
	check(_problem(gun, proof).is_empty(), "saved: %s" % _problem(gun, proof))


func test_unchanged_bytes_count_as_saved_where_the_editor_tells_none_are_unsaved() -> void:
	var gun := _edited(SAVED, GUN_B)
	var proof := _proof(false, false)
	proof.can_tell_unsaved = true
	check(_problem(gun, proof).is_empty(), "saved: %s" % _problem(gun, proof))


func test_an_unwritten_file_that_already_holds_the_replacement_is_not_saved_below_4_7() -> void:
	var gun := _edited(SAVED, GUN_B)
	check(not _problem(gun, _proof(false, false)).is_empty(), "not saved")


func test_unsaved_changes_left_after_the_save_are_not_saved() -> void:
	var gun := _edited(SAVED, GUN_B)
	var proof := _proof(true, true)
	proof.can_tell_unsaved = true
	proof.is_unsaved = true
	check(not _problem(gun, proof).is_empty(), "not saved")


func test_a_written_file_without_the_new_scene_is_not_saved() -> void:
	var gun := _edited(FIXTURES + "level.tscn", GUN_B)
	var params := _params(gun)
	params["scene"] = FIXTURES + "level.tscn"
	var problem := GodotDevBoundSave.written_problem(gun.get_parent(), params, _proof(true, true))
	check(not problem.is_empty(), "not saved")


func test_a_save_after_an_undo_is_refused() -> void:
	var restored := _edited(SAVED, GUN_A)
	var undone := _instance(GUN_B)
	var params := _params(undone)
	check(_refusal(restored.get_parent(), params) == "INVALID_STATE", "refused as INVALID_STATE")
	var problem := GodotDevBoundSave.written_problem(
		restored.get_parent(), params, _proof(true, true)
	)
	check(not problem.is_empty(), "not saved")


func test_a_save_bound_to_another_replacement_is_refused() -> void:
	var gun := _edited(SAVED, GUN_B)
	var params := _params(gun)
	params["replacement"] = str(_instance(GUN_B).get_instance_id())
	check(_refusal(gun.get_parent(), params) == "INVALID_STATE", "refused as INVALID_STATE")


## An edited scene at the path given whose Gun instances the gun scene given; returns the Gun.
func _edited(scene: String, gun_scene: String) -> Node:
	var root := Node3D.new()
	root.scene_file_path = scene
	var gun := _instance(gun_scene)
	gun.name = "Gun"
	root.add_child(gun)
	_made.append(root)
	return gun


## A fresh instance of a scene, freed after the test.
func _instance(scene: String) -> Node:
	var node := (load(scene) as PackedScene).instantiate(PackedScene.GEN_EDIT_STATE_INSTANCE)
	_made.append(node)
	return node


## The save's parameters, bound to the node given as the replacement of gun_a by gun_b.
func _params(replacement: Node) -> Dictionary:
	return {
		"scene": SAVED,
		"node_path": "Gun",
		"replacement": str(replacement.get_instance_id()),
		"new_scene": GUN_B,
	}


## What a save left: the file's bytes changed or not, its modified time moved or not, on an editor
## that can't tell unsaved scenes until the test says it can.
func _proof(is_rewritten: bool, is_touched: bool) -> GodotDevSaveProof:
	var proof := GodotDevSaveProof.new()
	proof.md5_before = "before"
	proof.md5_after = "after" if is_rewritten else "before"
	proof.time_before = 100
	proof.time_after = 101 if is_touched else 100
	return proof


## What keeps the save bound to the Gun given from counting as saved.
func _problem(gun: Node, proof: GodotDevSaveProof) -> String:
	return GodotDevBoundSave.written_problem(gun.get_parent(), _params(gun), proof)


## The code of the guard's refusal, or "" when it lets the save run.
func _refusal(root: Node, params: Dictionary) -> String:
	return str(GodotDevBoundSave.guard(root, params).get("code", ""))
