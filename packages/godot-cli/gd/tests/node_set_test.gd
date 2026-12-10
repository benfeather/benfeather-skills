extends "case.gd"
## godot_cli_editor.set_property's check, which reads a struct property's Godot literal before the
## toolkit's node.set_property sets it, and refuses what that would set as a zero, in single and
## batch mode alike (#442), with the toolkit's own readers.

const GodotCliNodeSet := preload("res://addons/godot_cli_mcp/node_set.gd")
const COERCE := preload("res://addons/godot_mcp_toolkit/contract/coerce.gd")
const SET_CHECK := preload("res://addons/godot_mcp_toolkit/contract/property_set_check.gd")
const SIZE := Vector3(2.3, 2.2, 1.08)
## A Vector3 literal, each entry's property and the value it should read as.
const LITERALS := [
	["Screen", "position", "Vector3(0, 1.4, -0.512)", Vector3(0, 1.4, -0.512)],
	["Area/Shape", "shape:size", "Vector3(2.3, 2.2, 1.08)", SIZE],
	["Screen", "transform", "Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 2, 3)", null],
	["Light", "light_color", "red", Color.RED],
]

var _root: Node


func finish() -> void:
	if is_instance_valid(_root):
		_root.free()


func test_a_literal_for_a_struct_property_goes_on_in_the_tagged_form() -> void:
	for literal: Array in LITERALS:
		var expected: Variant = literal[3]
		if expected == null:
			expected = Transform3D(Basis(), Vector3(1, 2, 3))
		var entry := {"node_path": literal[0], "property": literal[1], "value": literal[2]}
		var single := _checked(entry)
		var batch := _checked({"batch": [entry]})
		var value: Variant = single.get("params", {}).get("value")
		check(COERCE.coerce_value(value) == expected, "%s single: %s" % [literal, single])
		var entries: Array = batch.get("params", {}).get("batch", [{}])
		check(entries[0].get("value") == value, "%s batch as single: %s" % [literal, batch])


func test_a_misfit_is_refused_with_the_toolkits_own_message_in_both_modes() -> void:
	for misfit: Array in [["shape:size", "big"], ["shape:size", 4], ["position", "Vector2(1, 2)"]]:
		var path := "Area/Shape" if misfit[0] == "shape:size" else "Screen"
		var entry := {"node_path": path, "property": misfit[0], "value": misfit[1]}
		var before: Variant = GodotCliNodeSet.held(_scene().get_node(path), misfit[0])
		var said: String = (
			SET_CHECK.describe_set_drop(before, before, misfit[1], misfit[0])["error"]
		)
		var single := _checked(entry)
		check(single.get("error") == said, "%s single: %s, not %s" % [misfit, single, said])
		var batch := _checked({"batch": [{"node_path": "Screen", "property": "visible"}, entry]})
		check(str(batch.get("error")).contains(said), "%s batch: %s" % [misfit, batch])
		check(
			str(batch.get("error")).contains("entry 1"), "%s names its entry: %s" % [misfit, batch]
		)


func test_a_quaternion_literal_the_toolkit_cannot_tag_is_refused() -> void:
	var entry := {
		"node_path": "Screen", "property": "quaternion", "value": "Quaternion(0, 0, 0, 1)"
	}
	check(_checked(entry).has("error"), "refused: %s" % _checked(entry))


func test_what_the_check_does_not_cover_goes_on_unchanged() -> void:
	var tagged := {"type": "Vector3", "x": 1, "y": 2, "z": 3}
	var unchanged := [
		{"node_path": "Screen", "property": "position", "value": tagged},
		{"node_path": "Screen", "property": "editor_description", "value": "Vector3(1, 2, 3)"},
		{"node_path": "Gone", "property": "position", "value": "x"},
		{"node_path": "Screen", "property": "position"},
		{"node_path": "Area/Shape", "property": "shape:nothing", "value": "x"},
	]
	for entry: Dictionary in unchanged:
		check(_checked(entry).get("params") == entry, "%s: %s" % [entry, _checked(entry)])
	var batch := {"batch": unchanged, "make_unique": true}
	check(_checked(batch).get("params") == batch, "batch: %s" % _checked(batch))


func test_the_check_sets_nothing() -> void:
	_checked({"node_path": "Area/Shape", "property": "shape:size", "value": "big"})
	_checked({"node_path": "Screen", "property": "position", "value": "Vector3(9, 9, 9)"})
	var shape: BoxShape3D = _scene().get_node("Area/Shape").shape
	check(shape.size == Vector3.ONE, "size kept: %s" % shape.size)
	check(_scene().get_node("Screen").position == Vector3(5, 5, 5), "position kept")


## The check's verdict on params, against the test scene.
func _checked(params: Dictionary) -> Dictionary:
	var readers := GodotCliNodeSet.GodotCliSetReaders.new(
		Callable(COERCE, &"coerce_value"),
		Callable(COERCE, &"serialize_value"),
		Callable(SET_CHECK, &"describe_set_drop"),
		func(path: String) -> String: return path,
	)
	return GodotCliNodeSet.checked(_scene(), params, readers)


## A scene with a moved Node3D, a box shape and a light, made once per test.
func _scene() -> Node:
	if is_instance_valid(_root):
		return _root
	_root = Node3D.new()
	var screen := Node3D.new()
	screen.name = "Screen"
	screen.position = Vector3(5, 5, 5)
	_root.add_child(screen)
	var area := Area3D.new()
	area.name = "Area"
	_root.add_child(area)
	var shape := CollisionShape3D.new()
	shape.name = "Shape"
	shape.shape = BoxShape3D.new()
	area.add_child(shape)
	var light := OmniLight3D.new()
	light.name = "Light"
	_root.add_child(light)
	return _root
