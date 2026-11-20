extends "case.gd"
## godot_dev_editor.resource_write's parts: the value fit, the unpin of a ShaderMaterial's resave,
## and the write, which answers success only for what the saved file holds.

const ResourceWrite := preload("res://addons/godot_dev_mcp/resource_write.gd")
const ShaderPins := preload("res://addons/godot_dev_mcp/shader_pins.gd")
const ValueFit := preload("res://addons/godot_dev_mcp/value_fit.gd")
const HOLD := "res://tests/hold_written.tres"
const HOLD_TEXT := """[gd_resource type="Resource" format=3]

[ext_resource type="Script" path="res://tests/fixtures/hold.gd" id="1"]

[resource]
script = ExtResource("1")
"""
const TRANSFORM := "Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 2, 3)"


func finish() -> void:
	DirAccess.remove_absolute(ProjectSettings.globalize_path(HOLD))


func test_a_godot_literal_fits_its_declared_type() -> void:
	var fit := ValueFit.fit("Color(0.86, 0.8, 0.71, 1)", TYPE_COLOR, _untouched)
	check(fit["value"] == Color(0.86, 0.8, 0.71, 1), "colour literal: %s" % fit)
	fit = ValueFit.fit(TRANSFORM, TYPE_TRANSFORM3D, _untouched)
	check(fit["value"] == Transform3D(Basis(), Vector3(1, 2, 3)), "transform literal: %s" % fit)
	check(ValueFit.fit("red", TYPE_COLOR, _untouched)["value"] == Color.RED, "colour name")


func test_an_untagged_dictionary_fits_by_the_declared_components() -> void:
	var colour := ValueFit.fit({"r": 0.5, "g": 0.4, "b": 0.3}, TYPE_COLOR, _untouched)
	check(colour["value"] == Color(0.5, 0.4, 0.3, 1), "colour: %s" % colour)
	var vector := ValueFit.fit({"x": 1, "y": 2, "z": 3}, TYPE_VECTOR3I, _untouched)
	check(vector["value"] == Vector3i(1, 2, 3), "vector3i: %s" % vector)
	var short := ValueFit.fit({"x": 1}, TYPE_VECTOR2, _untouched)
	check(not short["error"].is_empty(), "a missing component fails: %s" % short)


func test_numbers_fit_only_without_loss() -> void:
	check(ValueFit.fit(3.0, TYPE_INT, _untouched)["value"] is int, "whole float to int")
	check(not ValueFit.fit(3.5, TYPE_INT, _untouched)["error"].is_empty(), "fraction to int fails")
	check(ValueFit.fit(2, TYPE_FLOAT, _untouched)["value"] is float, "int to float")


func test_what_reads_as_another_type_fails() -> void:
	var fit := ValueFit.fit("Vector2(1, 2)", TYPE_COLOR, _untouched)
	check(fit["error"] == "\"Vector2(1, 2)\" isn't a Color", "error: %s" % fit)


func test_a_tagged_wrapper_goes_to_the_toolkit() -> void:
	var tagged := {"type": "Color", "r": 1}
	var fit := ValueFit.fit(tagged, TYPE_COLOR, func(_raw: Variant) -> Variant: return Color.BLUE)
	check(fit["value"] == Color.BLUE, "coerced: %s" % fit)


func test_a_resave_keeps_only_the_parameters_held_and_set() -> void:
	var before := "[sub_resource type=\"ShaderMaterial\" id=\"a\"]\n\n[resource]\n"
	before += "shader_parameter/tint = Color(1, 0, 0, 1)\n"
	var after := "[sub_resource type=\"ShaderMaterial\" id=\"a\"]\nshader_parameter/x = 0.0\n\n"
	after += "[sub_resource type=\"ShaderMaterial\" id=\"b\"]\nshader_parameter/y = 0.0\n\n"
	after += "[resource]\nrender_priority = 0\nshader_parameter/tint = Color(1, 0, 0, 1)\n"
	after += "shader_parameter/puddles = 0.6\nshader_parameter/offset = Vector3(0, 0, 0)\n"
	var stripped := ShaderPins.strip(before, after, PackedStringArray(["shader_parameter/puddles"]))
	var expected := "[sub_resource type=\"ShaderMaterial\" id=\"a\"]\n\n"
	expected += "[sub_resource type=\"ShaderMaterial\" id=\"b\"]\nshader_parameter/y = 0.0\n\n"
	expected += "[resource]\nrender_priority = 0\nshader_parameter/tint = Color(1, 0, 0, 1)\n"
	expected += "shader_parameter/puddles = 0.6\n"
	check(stripped["text"] == expected, "text:\n%s" % stripped["text"])
	var dropped := PackedStringArray(["shader_parameter/x", "shader_parameter/offset"])
	check(stripped["dropped"] == dropped, "dropped: %s" % stripped["dropped"])


func test_a_transform_literal_lands_in_the_saved_file() -> void:
	var written := _write({"hip": TRANSFORM, "speed": 2.5})
	check(written["ok"], "written: %s" % written)
	var saved := ResourceLoader.load(HOLD, "", ResourceLoader.CACHE_MODE_IGNORE)
	check(saved.get("hip") == Transform3D(Basis(), Vector3(1, 2, 3)), "hip: %s" % saved.get("hip"))
	check(is_equal_approx(saved.get("speed"), 2.5), "speed: %s" % saved.get("speed"))


func test_a_value_that_does_not_fit_changes_nothing() -> void:
	var written := _write({"speed": 3.0, "hip": "Vector3(1, 2, 3)"})
	check(written.get("code") == "INVALID_VALUE", "code: %s" % written)
	check(FileAccess.get_file_as_string(HOLD) == HOLD_TEXT, "the file is unchanged")


func test_an_unknown_property_fails() -> void:
	var written := _write({"hips": TRANSFORM})
	check(str(written.get("hint")).contains("has no property hips"), "hint: %s" % written)


func test_a_set_the_saved_file_does_not_hold_fails_naming_it() -> void:
	var written := _write({"locked": 4.0})
	check(written.get("code") == "SAVE_FAILED", "code: %s" % written)
	var said := "locked asked 4.0, saved 1.0"
	check(str(written.get("hint")) == said, "hint: %s" % written.get("hint"))


## Writes the properties to a fresh copy of the hold resource.
func _write(properties: Dictionary) -> Dictionary:
	var file := FileAccess.open(HOLD, FileAccess.WRITE)
	file.store_string(HOLD_TEXT)
	file.close()
	var params := {"file_path": HOLD, "properties": properties}
	return ResourceWrite.write(params, _untouched)


func _untouched(raw: Variant) -> Variant:
	return raw
