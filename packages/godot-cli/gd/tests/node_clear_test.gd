extends "case.gd"
## godot_dev_editor.clear_property, which clears an Object-typed node property to null as the
## inspector's Clear does, where the toolkit's node_set_property refuses null. speaker.tscn's Player
## plays tone.tres and its Other plays hum.tres.

const GodotDevNodeClear := preload("res://addons/godot_dev_mcp/node_clear.gd")
const PropertySetCheck := preload("res://addons/godot_mcp_toolkit/contract/property_set_check.gd")
const FIXTURES := "res://tests/fixtures/"
const SPEAKER := FIXTURES + "speaker.tscn"
const TONE := FIXTURES + "tone.tres"
const HUM := FIXTURES + "hum.tres"
const SAVED := "res://tests/speaker_cleared.tscn"

var _root: Node
var _recorded: Array = []


func finish() -> void:
	if is_instance_valid(_root):
		_root.free()
	DirAccess.remove_absolute(ProjectSettings.globalize_path(SAVED))


# When this fails, the pinned toolkit release accepts null itself: route node_set_property's null
# back to it and remove clear_property:
# https://github.com/NPGameDev/godot-mcp-toolkit/issues/156.
func test_the_pinned_toolkit_reads_a_cleared_resource_as_a_dropped_value() -> void:
	var player := AudioStreamPlayer3D.new()
	player.stream = load(TONE)
	var before: Variant = player.stream
	player.set("stream", null)
	var outcome := PropertySetCheck.describe_set_drop(before, player.get("stream"), null, "stream")
	player.free()
	check(outcome.get("status") == "dropped", "the toolkit's check: %s" % outcome)


func test_a_cleared_resource_saves_with_no_value_and_leaves_other_resources_as_they_were() -> void:
	var before := {TONE: FileAccess.get_md5(TONE), HUM: FileAccess.get_md5(HUM)}
	var cleared := _clear({"node_path": "Player", "property": "stream"})
	check(cleared.get("success") == true, "cleared: %s" % cleared)
	check(ResourceSaver.save(_packed(), SAVED) == OK, "saved")
	var saved := FileAccess.get_file_as_string(SAVED)
	check(not saved.contains("tone.tres"), "the saved scene drops tone.tres:\n%s" % saved)
	check(saved.contains("hum.tres"), "the saved scene keeps Other's hum.tres:\n%s" % saved)
	var player := (
		(load(SAVED) as PackedScene).instantiate().get_node("Player") as AudioStreamPlayer3D
	)
	check(player.stream == null, "the saved Player's stream: %s" % player.stream)
	player.get_parent().free()
	for path: String in before:
		check(FileAccess.get_md5(path) == before[path], "%s is unchanged" % path)


func test_the_clear_is_recorded_with_the_value_it_replaced() -> void:
	_clear({"node_path": "Player", "property": "stream"})
	check(_recorded.size() == 1, "recorded once: %s" % [_recorded])
	var record: Array = _recorded[0] if _recorded.size() == 1 else [null, "", null]
	check(record[0] == _root.get_node("Player") and record[1] == "stream", "record: %s" % [record])
	check(record[2] is AudioStream and (record[2] as Resource).resource_path == TONE, "previous")


func test_a_property_that_null_does_not_clear_changes_nothing() -> void:
	var refused := _clear({"node_path": "Player", "property": "volume_db"})
	check(refused.get("code") == "INVALID_VALUE", "refused: %s" % refused)
	check(is_equal_approx(_root.get_node("Player").volume_db, -6.0), "volume_db is unchanged")
	check(_recorded.is_empty(), "nothing recorded")


func test_a_missing_node_or_property_changes_nothing() -> void:
	var no_node := _clear({"node_path": "Gone", "property": "stream"})
	check(no_node.get("code") == "NOT_FOUND", "no node: %s" % no_node)
	var no_property := _clear({"node_path": "Player", "property": "sound"})
	check(no_property.get("code") == "PROPERTY_NOT_FOUND", "no property: %s" % no_property)
	check(_root.get_node("Player").stream != null, "Player keeps its stream")
	check(_recorded.is_empty(), "nothing recorded")


func test_no_edited_scene_is_refused() -> void:
	var refused := GodotDevNodeClear.clear(
		null, {"node_path": "Player", "property": "stream"}, _record
	)
	check(refused.get("code") == "NO_SCENE", "refused: %s" % refused)


## Clears on speaker.tscn, opened once per test as the editor opens it, recording into _recorded.
func _clear(params: Dictionary) -> Dictionary:
	if _root == null:
		_root = (load(SPEAKER) as PackedScene).instantiate(PackedScene.GEN_EDIT_STATE_MAIN)
	return GodotDevNodeClear.clear(_root, params, _record)


func _record(node: Node, property: String, previous: Variant) -> void:
	_recorded.append([node, property, previous])


func _packed() -> PackedScene:
	var packed := PackedScene.new()
	packed.pack(_root)
	return packed
