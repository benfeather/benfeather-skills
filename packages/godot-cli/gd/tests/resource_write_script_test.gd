extends "case.gd"
## godot_dev_editor.resource_write on a resource with several stored properties: a write of one
## property, the script among them, keeps the rest as saved (#302).

const GodotDevResourceWrite := preload("res://addons/godot_dev_mcp/resource_write.gd")
const Toolkit := preload("toolkit.gd")
const STORED := "res://tests/stored_written.tres"
const STORED_TEXT := """[gd_resource type="Resource" format=3]

[ext_resource type="Script" path="res://tests/fixtures/hold.gd" id="1"]

[sub_resource type="Gradient" id="2"]

[resource]
script = ExtResource("1")
hip = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 2, 3)
speed = 2.5
inner = SubResource("2")
mode = 4
items = Array[int]([1, 2])
"""
const HOLD := {"type": "Resource", "path": "res://tests/fixtures/hold.gd"}
const MOVED := {"type": "Resource", "path": "res://tests/fixtures/hold_moved.gd"}


func finish() -> void:
	DirAccess.remove_absolute(ProjectSettings.globalize_path(STORED))


func test_setting_one_property_keeps_the_other_stored_ones() -> void:
	var written := _write({"speed": 3.0})
	check(written["ok"], "written: %s" % written)
	var saved := _saved()
	check(is_equal_approx(saved.get("speed"), 3.0), "speed: %s" % saved.get("speed"))
	_check_kept(saved, ["hip", "inner", "mode"])
	check(saved.get("items") == [1, 2], "items kept: %s" % [saved.get("items")])


func test_setting_the_script_keeps_the_stored_properties_it_holds() -> void:
	for properties: Dictionary in [{"script": HOLD}, {"script": MOVED}]:
		var written := _write(properties)
		check(written["ok"], "written: %s" % written)
		var saved := _saved()
		var speed: Variant = saved.get("speed")
		check(is_equal_approx(speed, 2.5), "%s, speed: %s" % [properties, speed])
		_check_kept(saved, ["hip", "inner", "mode"])
	var text := FileAccess.get_file_as_string(STORED)
	check(text.contains("hold_moved.gd"), "the script is moved:\n%s" % text)


func test_a_new_script_without_a_stored_property_names_it() -> void:
	var written := _write({"script": MOVED})
	# hold_moved.gd has no items, so the saved [1, 2] is lost, and the write says so.
	var warnings: Array = written["data"]["warnings"] if written["ok"] else []
	check("\n".join(warnings).contains("items"), "the lost items are named: %s" % written)


func test_setting_the_script_and_a_property_it_holds_keeps_the_rest() -> void:
	var written := _write({"speed": 4.0, "script": MOVED})
	check(written["ok"], "written: %s" % written)
	var saved := _saved()
	check(is_equal_approx(saved.get("speed"), 4.0), "speed: %s" % saved.get("speed"))
	_check_kept(saved, ["hip", "inner", "mode"])


## Writes the properties to a fresh copy of the stored resource.
func _write(properties: Dictionary) -> Dictionary:
	var file := FileAccess.open(STORED, FileAccess.WRITE)
	file.store_string(STORED_TEXT)
	file.close()
	return GodotDevResourceWrite.write(
		{"file_path": STORED, "properties": properties}, Toolkit.readers()
	)


## The written resource as the file holds it, past the cache.
func _saved() -> Resource:
	return ResourceLoader.load(STORED, "", ResourceLoader.CACHE_MODE_IGNORE)


## Checks the saved resource still holds each of the stored text's values named.
func _check_kept(saved: Resource, names: Array[String]) -> void:
	var stored := {"hip": Transform3D(Basis(), Vector3(1, 2, 3)), "mode": 4, "inner": "Gradient"}
	for name in names:
		var value: Variant = saved.get(name)
		var held: Variant = value.get_class() if value is Object else value
		check(held == stored[name], "%s kept: %s" % [name, value])
