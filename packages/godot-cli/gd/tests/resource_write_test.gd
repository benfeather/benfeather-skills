extends "case.gd"
## godot_dev_editor.resource_write's parts: the value fit, the unpin of a ShaderMaterial's resave,
## and the write, which answers success only for what the saved file holds.

const ResourceWrite := preload("res://addons/godot_dev_mcp/resource_write.gd")
const ShaderPins := preload("res://addons/godot_dev_mcp/shader_pins.gd")
const ToolkitReaders := preload("res://addons/godot_dev_mcp/toolkit_readers.gd")
const ValueFit := preload("res://addons/godot_dev_mcp/value_fit.gd")
const HOLD := "res://tests/hold_written.tres"
const HOLD_TEXT := """[gd_resource type="Resource" format=3]

[ext_resource type="Script" path="res://tests/fixtures/hold.gd" id="1"]

[resource]
script = ExtResource("1")
"""
const MATERIAL := "res://tests/material_written.tres"
const SHADER := "res://tests/fixtures/tint.gdshader"
const MATERIAL_TEXT := """[gd_resource type="ShaderMaterial" format=3]

[ext_resource type="Shader" path="res://tests/fixtures/tint.gdshader" id="1"]

[resource]
shader = ExtResource("1")
shader_parameter/puddles = 0.5
"""
const BARE_MATERIAL_TEXT := '[gd_resource type="ShaderMaterial" format=3]\n\n[resource]\n'
const TRANSFORM := "Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 2, 3)"
const TINT := "shader_parameter/tint"


func finish() -> void:
	for path in [HOLD, MATERIAL]:
		DirAccess.remove_absolute(ProjectSettings.globalize_path(path))


func test_a_godot_literal_fits_its_declared_type() -> void:
	var fit := ValueFit.fit("Color(0.86, 0.8, 0.71, 1)", TYPE_COLOR, _readers())
	check(fit["value"] == Color(0.86, 0.8, 0.71, 1), "colour literal: %s" % fit)
	fit = ValueFit.fit(TRANSFORM, TYPE_TRANSFORM3D, _readers())
	check(fit["value"] == Transform3D(Basis(), Vector3(1, 2, 3)), "transform literal: %s" % fit)
	check(ValueFit.fit("red", TYPE_COLOR, _readers())["value"] == Color.RED, "colour name")


func test_an_untagged_dictionary_fits_by_the_declared_components() -> void:
	var colour := ValueFit.fit({"r": 0.5, "g": 0.4, "b": 0.3}, TYPE_COLOR, _readers())
	check(colour["value"] == Color(0.5, 0.4, 0.3, 1), "colour: %s" % colour)
	var vector := ValueFit.fit({"x": 1, "y": 2, "z": 3}, TYPE_VECTOR3I, _readers())
	check(vector["value"] == Vector3i(1, 2, 3), "vector3i: %s" % vector)
	var short := ValueFit.fit({"x": 1}, TYPE_VECTOR2, _readers())
	check(not short["error"].is_empty(), "a missing component fails: %s" % short)


func test_numbers_fit_only_without_loss() -> void:
	check(ValueFit.fit(3.0, TYPE_INT, _readers())["value"] is int, "whole float to int")
	check(not ValueFit.fit(3.5, TYPE_INT, _readers())["error"].is_empty(), "fraction to int fails")
	check(ValueFit.fit(2, TYPE_FLOAT, _readers())["value"] is float, "int to float")


func test_what_reads_as_another_type_fails() -> void:
	var fit := ValueFit.fit("Vector2(1, 2)", TYPE_COLOR, _readers())
	check(fit["error"] == '"Vector2(1, 2)" isn\'t a Color', "error: %s" % fit)


func test_a_tagged_wrapper_goes_to_the_toolkit() -> void:
	var readers := ToolkitReaders.new(
		func(_raw: Variant) -> Variant: return Color.BLUE, _none, _fit
	)
	var fit := ValueFit.fit({"type": "Color", "r": 1}, TYPE_COLOR, readers)
	check(fit["value"] == Color.BLUE, "coerced: %s" % fit)


func test_a_packed_array_fits_element_by_element_or_fails() -> void:
	var points := [{"x": 1, "y": 2, "z": 3}, "Vector3(4, 5, 6)"]
	var fit := ValueFit.fit(points, TYPE_PACKED_VECTOR3_ARRAY, _readers())
	var expected := PackedVector3Array([Vector3(1, 2, 3), Vector3(4, 5, 6)])
	check(fit["value"] == expected, "vectors: %s" % fit)
	check(
		(
			ValueFit.fit([1.0, 2], TYPE_PACKED_INT32_ARRAY, _readers())["value"]
			== PackedInt32Array([1, 2])
		),
		"ints"
	)
	var misfits := [
		[[[1, 2, 3]], TYPE_PACKED_VECTOR3_ARRAY],
		[[1.5, 2], TYPE_PACKED_INT32_ARRAY],
		[[256], TYPE_PACKED_BYTE_ARRAY],
	]
	for misfit: Array in misfits:
		var refused := ValueFit.fit(misfit[0], misfit[1], _readers())
		check(str(refused["error"]).contains("element 0"), "%s refused: %s" % [misfit, refused])


func test_a_wrapper_that_reads_as_nothing_fails() -> void:
	var wrapper := {"type": "Resource", "path": "res://tests/gone.tres"}
	var missing := ValueFit.fit(wrapper, TYPE_OBJECT, _readers())
	check(str(missing["error"]).contains("gone.tres doesn't load"), "missing: %s" % missing)
	var nothing := ToolkitReaders.new(func(_raw: Variant) -> Variant: return null, _none, _fit)
	check(not ValueFit.fit({"type": "Resource"}, TYPE_OBJECT, nothing)["error"].is_empty(), "null")
	var bad := func(_raw: Variant) -> Variant: return {"_coerce_error": "no such class"}
	var refused := ValueFit.fit({"type": "X"}, TYPE_NIL, ToolkitReaders.new(bad, _none, _fit))
	check(refused["error"] == "no such class", "coerce error: %s" % refused)


func test_a_resave_drops_only_the_defaults_godot_pinned() -> void:
	# The file held CRLF lines and an integer id, which Godot renames on save.
	var before := '[sub_resource type="ShaderMaterial" id="1"]\r\nshader_parameter/x = 0.0\r\n\r\n'
	before += "[resource]\r\nshader_parameter/held = 0.0\r\n"
	var after := '[sub_resource type="ShaderMaterial" id="ShaderMaterial_ab12c"]\n'
	after += "shader_parameter/x = 0.0\nshader_parameter/y = 0.0\nshader_parameter/z = 2.0\n\n"
	after += "[resource]\nshader_parameter/held = 0.0\nshader_parameter/tint = Color(1, 0, 0, 1)\n"
	after += "shader_parameter/puddles = 0.5\nshader_parameter/offset = Vector3(0, 0, 0)\n"
	var zeros := {"shader_parameter/x": 0.0, "shader_parameter/y": 0.0, "shader_parameter/z": 0.0}
	var defaults := {
		"shader_parameter/held": 0.0,
		"shader_parameter/tint": Color(1, 0, 0, 1),
		"shader_parameter/puddles": 0.5,
		"shader_parameter/offset": Vector3.ZERO,
	}
	var sections := {
		"ShaderMaterial_ab12c": {"was": "1", "defaults": zeros},
		ShaderPins.MAIN: {"was": ShaderPins.MAIN, "defaults": defaults},
	}
	var asked := {TINT: Color(1, 0, 0, 1), "shader_parameter/puddles": null}
	var stripped := ShaderPins.strip(before, after, sections, asked)
	var expected := '[sub_resource type="ShaderMaterial" id="ShaderMaterial_ab12c"]\n'
	expected += "shader_parameter/x = 0.0\nshader_parameter/z = 2.0\n\n"
	expected += "[resource]\nshader_parameter/held = 0.0\n"
	expected += "shader_parameter/tint = Color(1, 0, 0, 1)\n"
	check(stripped["text"] == expected, "text:\n%s" % stripped["text"])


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


func test_a_resource_path_that_does_not_load_changes_nothing() -> void:
	var written := _write({"speed": 3.0, "inner": {"type": "Resource", "path": "res://gone.tres"}})
	check(written.get("code") == "INVALID_VALUE", "code: %s" % written)
	check(FileAccess.get_file_as_string(HOLD) == HOLD_TEXT, "the file is unchanged")


func test_an_unknown_property_fails() -> void:
	var written := _write({"hips": TRANSFORM})
	check(str(written.get("hint")).contains("has no property hips"), "hint: %s" % written)


func test_a_set_the_saved_file_does_not_hold_fails_naming_it() -> void:
	var written := _write({"locked": 4.0})
	check(written.get("code") == "SAVE_FAILED", "code: %s" % written)
	check(str(written.get("hint")) == "locked asked 4.0, saved 1.0", "hint: %s" % written)
	# The check reads the file, not the editor's copy, which holds what the file never saves.
	written = _write({"scratch": 5})
	check(str(written.get("hint")) == "scratch asked 5, saved 0", "scratch: %s" % written)


func test_a_typed_array_and_an_embedded_resource_land() -> void:
	var written := _write({"items": [1.0, 2.0], "inner": {"type": "Resource", "class": "Gradient"}})
	check(written["ok"], "written: %s" % written)
	var saved := ResourceLoader.load(HOLD, "", ResourceLoader.CACHE_MODE_IGNORE)
	check(saved.get("items") == [1, 2], "items: %s" % [saved.get("items")])
	check(saved.get("inner") is Gradient, "inner: %s" % saved.get("inner"))


func test_a_held_copy_the_file_has_moved_past_is_refused() -> void:
	_reset(HOLD, HOLD_TEXT)
	var held := ResourceLoader.load(HOLD)
	var edited := HOLD_TEXT + "speed = 7.0\n"
	_reset(HOLD, edited)
	var written := ResourceWrite.write(
		{"file_path": HOLD, "properties": {"hip": TRANSFORM}}, _readers()
	)
	check(written.get("code") == "INVALID_STATE", "code: %s (holding %s)" % [written, held])
	check(FileAccess.get_file_as_string(HOLD) == edited, "the disk's edit is kept")


func test_a_held_copy_that_differs_only_in_what_is_not_saved_is_written() -> void:
	_reset(HOLD, HOLD_TEXT)
	var held := ResourceLoader.load(HOLD)
	held.set("scratch", 3)
	var written := ResourceWrite.write(
		{"file_path": HOLD, "properties": {"speed": 2.0}}, _readers()
	)
	check(written["ok"], "written: %s" % written)


func test_a_shader_parameter_lands_and_only_pinned_defaults_are_dropped() -> void:
	var written := _write_material(MATERIAL_TEXT, {TINT: "Color(0.86, 0.8, 0.71, 1)"})
	check(written["ok"], "written: %s" % written)
	var text := FileAccess.get_file_as_string(MATERIAL)
	check(text.contains("%s = Color(0.86, 0.8, 0.71, 1)" % TINT), "tint:\n%s" % text)
	check(text.contains("shader_parameter/puddles = 0.5"), "the held default is kept:\n%s" % text)
	check(not text.contains("shader_parameter/offset"), "the pinned default is dropped:\n%s" % text)


func test_a_null_shader_parameter_unpins_it() -> void:
	var written := _write_material(MATERIAL_TEXT, {"shader_parameter/puddles": null})
	check(written["ok"], "written: %s" % written)
	var text := FileAccess.get_file_as_string(MATERIAL)
	check(not text.contains("shader_parameter/puddles"), "unpinned:\n%s" % text)


func test_a_shader_set_in_the_call_declares_its_parameters() -> void:
	var shader := {"type": "Resource", "path": SHADER}
	var written := _write_material(BARE_MATERIAL_TEXT, {TINT: "red", "shader": shader})
	check(written["ok"], "written: %s" % written)
	var text := FileAccess.get_file_as_string(MATERIAL)
	check(text.contains("%s = Color(1, 0, 0, 1)" % TINT), "tint:\n%s" % text)
	written = _write_material(MATERIAL_TEXT, {"shader": null})
	check(written["ok"], "a null shader: %s" % written)


## Writes the properties to a fresh copy of the hold resource.
func _write(properties: Dictionary) -> Dictionary:
	_reset(HOLD, HOLD_TEXT)
	return ResourceWrite.write({"file_path": HOLD, "properties": properties}, _readers())


## Writes the properties to a fresh material holding the text.
func _write_material(text: String, properties: Dictionary) -> Dictionary:
	_reset(MATERIAL, text)
	return ResourceWrite.write({"file_path": MATERIAL, "properties": properties}, _readers())


func _reset(path: String, text: String) -> void:
	var file := FileAccess.open(path, FileAccess.WRITE)
	file.store_string(text)
	file.close()


## Stand-ins for the toolkit's readers: a Resource wrapper loads its path or makes its class, and a
## typed array property takes the array's values.
func _readers() -> ToolkitReaders:
	return ToolkitReaders.new(_coerce, _missing, _fit)


func _coerce(raw: Variant) -> Variant:
	if not (raw is Dictionary and raw.get("type") == "Resource"):
		return raw
	if raw.has("class"):
		return ClassDB.instantiate(raw["class"])
	return load(raw["path"]) if ResourceLoader.exists(raw["path"]) else null


func _missing(raw: Variant) -> String:
	var path := str(raw.get("path", "")) if raw is Dictionary else ""
	return path if not path.is_empty() and not ResourceLoader.exists(path) else ""


func _none(_raw: Variant) -> String:
	return ""


func _fit(target: Object, property: String, value: Variant) -> Dictionary:
	var current: Variant = target.get(property)
	if current is Array and (current as Array).is_typed():
		var typed: Array = (current as Array).duplicate()
		typed.assign(value)
		return {"value": typed, "warning": "", "error": ""}
	return {"value": value, "warning": "", "error": ""}
