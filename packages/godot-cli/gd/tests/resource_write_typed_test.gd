extends "case.gd"
## godot_cli_editor.resource_write on a typed array, which it fits element by element, and a typed
## dictionary, which it fits key by key and value by value (#439).

const GodotCliResourceWrite := preload("res://addons/godot_cli_mcp/resource_write.gd")
const Toolkit := preload("toolkit.gd")
const HOLD := "res://tests/typed_written.tres"
const HOLD_TEXT := """[gd_resource type="Resource" format=3]

[ext_resource type="Script" path="res://tests/fixtures/hold.gd" id="1"]

[resource]
script = ExtResource("1")
"""


func finish() -> void:
	DirAccess.remove_absolute(ProjectSettings.globalize_path(HOLD))


func test_a_typed_array_refuses_an_element_that_does_not_fit() -> void:
	var written := _write({"items": [1, 2.5]})
	check(written.get("code") == "INVALID_VALUE", "a fraction refused: %s" % written)
	check(FileAccess.get_file_as_string(HOLD) == HOLD_TEXT, "the file is unchanged")
	written = _write({"textures": [{"type": "Resource", "class": "Gradient"}]})
	check(
		str(written.get("hint")).contains("isn't a Texture2D"), "a Gradient refused: %s" % written
	)
	written = _write({"textures": [{"type": "Resource", "class": "GradientTexture1D"}]})
	check(written["ok"], "a texture lands: %s" % written)


func test_a_typed_dictionary_fits_each_key_and_value() -> void:
	var shelf := {"type": "Resource", "class": "GradientTexture1D"}
	var written := _write({"counts": {"a": 3, "b": 4.0}, "shelves": {"2": shelf}})
	check(written["ok"], "written: %s" % written)
	check(
		FileAccess.get_file_as_string(HOLD).contains('Dictionary[String, int]({\n"a": 3,'),
		"saved typed, with ints: %s" % FileAccess.get_file_as_string(HOLD)
	)
	var saved := ResourceLoader.load(HOLD, "", ResourceLoader.CACHE_MODE_IGNORE)
	var shelves: Dictionary = saved.get("shelves")
	check(shelves.get(2) is GradientTexture1D, "an int key: %s" % shelves)


func test_a_typed_dictionary_refuses_a_key_or_value_that_does_not_fit() -> void:
	var misfits := [
		{"counts": {"a": 2.5}},
		{"shelves": {"x": {"type": "Resource", "class": "GradientTexture1D"}}},
		{"shelves": {"1": {"type": "Resource", "class": "Gradient"}}},
	]
	for misfit: Dictionary in misfits:
		var written := _write(misfit)
		check(written.get("code") == "INVALID_VALUE", "%s refused: %s" % [misfit, written])
		check(FileAccess.get_file_as_string(HOLD) == HOLD_TEXT, "%s: unchanged" % misfit)


## Writes the properties to a fresh copy of the hold resource.
func _write(properties: Dictionary) -> Dictionary:
	var file := FileAccess.open(HOLD, FileAccess.WRITE)
	file.store_string(HOLD_TEXT)
	file.close()
	return GodotCliResourceWrite.write(
		{"file_path": HOLD, "properties": properties}, Toolkit.readers()
	)
