extends "case.gd"
## godot_dev_editor.resource_write, which answers success only for what the saved file holds, with
## the toolkit's own readers.

const GodotDevResourceWrite := preload("res://addons/godot_dev_mcp/resource_write.gd")
const Toolkit := preload("toolkit.gd")
const GodotDevValueFit := preload("res://addons/godot_dev_mcp/value_fit.gd")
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
const LOOSE := "res://tests/loose_written.tres"
const LOOSE_TEXT := """[gd_resource type="Resource" format=3]

[ext_resource type="Script" path="res://tests/fixtures/loose.gd" id="1"]

[resource]
script = ExtResource("1")
"""
const TRANSFORM := "Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 2, 3)"
const TINT := "shader_parameter/tint"


func finish() -> void:
	for path in [HOLD, MATERIAL, LOOSE]:
		DirAccess.remove_absolute(ProjectSettings.globalize_path(path))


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


func test_a_failed_check_puts_the_file_and_the_held_copy_back() -> void:
	_reset(HOLD, HOLD_TEXT)
	var held := ResourceLoader.load(HOLD)
	var written := GodotDevResourceWrite.write(
		{"file_path": HOLD, "properties": {"speed": 3.0, "scratch": 5}}, Toolkit.readers()
	)
	check(written.get("code") == "SAVE_FAILED", "code: %s" % written)
	check(FileAccess.get_file_as_string(HOLD) == HOLD_TEXT, "the file is put back")
	check(is_equal_approx(held.get("speed"), 1.0), "the held copy is put back: %s" % held.speed)
	written = GodotDevResourceWrite.write(
		{"file_path": HOLD, "properties": {"speed": 2.0}}, Toolkit.readers()
	)
	check(written["ok"], "the next write is free to land: %s" % written)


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
	var written := GodotDevResourceWrite.write(
		{"file_path": HOLD, "properties": {"hip": TRANSFORM}}, Toolkit.readers()
	)
	check(written.get("code") == "INVALID_STATE", "code: %s (holding %s)" % [written, held])
	check(FileAccess.get_file_as_string(HOLD) == edited, "the disk's edit is kept")


func test_a_held_copy_that_differs_only_in_what_is_not_saved_is_written() -> void:
	_reset(HOLD, HOLD_TEXT)
	var held := ResourceLoader.load(HOLD)
	held.set("scratch", 3)
	var written := GodotDevResourceWrite.write(
		{"file_path": HOLD, "properties": {"speed": 2.0}}, Toolkit.readers()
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


func test_a_held_material_that_only_listed_its_defaults_is_written() -> void:
	_reset(MATERIAL, MATERIAL_TEXT)
	var held := ResourceLoader.load(MATERIAL)
	# Listing the parameters pins every default in memory, as an open scene's inspector does.
	held.get_property_list()
	var written := GodotDevResourceWrite.write(
		{"file_path": MATERIAL, "properties": {TINT: "red"}}, Toolkit.readers()
	)
	check(written["ok"], "written: %s" % written)
	held.set("shader_parameter/puddles", 0.9)
	written = GodotDevResourceWrite.write(
		{"file_path": MATERIAL, "properties": {TINT: "blue"}}, Toolkit.readers()
	)
	check(written.get("code") == "INVALID_STATE", "a real edit is refused: %s" % written)
	var hint := str(written.get("hint"))
	check(hint.contains("reopen") and hint.contains("Don't save"), "no save advised: %s" % hint)


func test_an_inline_resource_fits_its_own_properties() -> void:
	var box := {"bg_color": "Color(1, 0, 0, 1)", "border_width_left": 2.0}
	var inner := {"type": "Resource", "class": "StyleBoxFlat", "properties": box}
	var written := _write({"inner": inner})
	check(written["ok"], "written: %s" % written)
	var saved: StyleBoxFlat = ResourceLoader.load(HOLD, "", ResourceLoader.CACHE_MODE_IGNORE).inner
	check(saved.bg_color == Color.RED, "bg_color: %s" % saved.bg_color)
	check(saved.border_width_left == 2, "border: %s" % saved.border_width_left)
	var nested := {"type": "Resource", "class": "GradientTexture2D", "properties": {"width": 2.5}}
	var misfits := [
		{"border_width_left": 2.7},
		{"corner_detail": "nope"},
		{"shadow_size": 1, "texture": nested},
	]
	for misfit: Dictionary in misfits:
		inner = {"type": "Resource", "class": "StyleBoxFlat", "properties": misfit}
		written = _write({"speed": 3.0, "inner": inner})
		check(written.get("code") == "INVALID_VALUE", "%s refused: %s" % [misfit, written])
		check(FileAccess.get_file_as_string(HOLD) == HOLD_TEXT, "%s: unchanged" % misfit)
	inner = {"type": "Resource", "class": "StyleBoxTexture", "properties": {"texture": nested}}
	written = _write({"inner": inner})
	check(str(written.get("hint")).contains("width"), "nested refused: %s" % written)


func test_a_resource_of_another_class_is_refused() -> void:
	var gradient := {"type": "Resource", "class": "GradientTexture1D"}
	check(_write({"tex": gradient})["ok"], "a Texture2D lands")
	var misfits := [{"type": "Resource", "path": SHADER}, {"type": "Resource", "class": "Gradient"}]
	for misfit: Dictionary in misfits:
		var written := _write({"speed": 3.0, "tex": misfit})
		check(written.get("code") == "INVALID_VALUE", "%s refused: %s" % [misfit, written])
		check(FileAccess.get_file_as_string(HOLD) == HOLD_TEXT, "%s: unchanged" % misfit)
	# A hint may name a script's global class rather than an engine class.
	_reset(HOLD, HOLD_TEXT)
	var scripted := {"type": TYPE_OBJECT, "hint": PROPERTY_HINT_RESOURCE_TYPE}
	scripted["hint_string"] = "Texture2D,HoldFixture"
	var held := GodotDevValueFit.fit_entry(
		{"type": "Resource", "path": HOLD}, scripted, Toolkit.readers()
	)
	check(held["error"] == "", "a HoldFixture fits: %s" % held)
	scripted["hint_string"] = "Texture2D"
	held = GodotDevValueFit.fit_entry(
		{"type": "Resource", "path": HOLD}, scripted, Toolkit.readers()
	)
	check(held["error"] == "Resource(%s) isn't a Texture2D" % HOLD, "refused: %s" % held)
	var grain := {"shader_parameter/grain": {"type": "Resource", "class": "Gradient"}}
	var written := _write_material(MATERIAL_TEXT, grain)
	check(written.get("code") == "INVALID_VALUE", "a sampler refuses a Gradient: %s" % written)
	check(FileAccess.get_file_as_string(MATERIAL) == MATERIAL_TEXT, "the material is unchanged")


func test_an_inline_resource_inside_an_untyped_array_or_dictionary_fits_its_properties() -> void:
	var misfit := {"type": "Resource", "class": "StyleBoxFlat"}
	misfit["properties"] = {"border_width_left": 2.7}
	for properties: Dictionary in [{"bag": [misfit]}, {"table": {"k": misfit}}]:
		var written := _write(properties)
		check(written.get("code") == "INVALID_VALUE", "%s refused: %s" % [properties, written])
		check(FileAccess.get_file_as_string(HOLD) == HOLD_TEXT, "%s: unchanged" % properties)
	var fits := {
		"type": "Resource", "class": "StyleBoxFlat", "properties": {"border_width_left": 2}
	}
	var written := _write({"bag": [1, fits, null], "table": {"k": fits, "n": 2}})
	check(written["ok"], "fitting ones land: %s" % written)


func test_a_typed_array_of_a_script_without_a_class_name_holds_it_by_the_script() -> void:
	_reset(LOOSE, LOOSE_TEXT)
	var written := _write({"looses": [{"type": "Resource", "path": LOOSE}]})
	check(written["ok"], "a Loose lands: %s" % written)
	written = _write({"looses": [{"type": "Resource", "path": SHADER}]})
	check(str(written.get("hint")).contains("loose.gd"), "a Shader refused: %s" % written)


func test_an_enum_holds_only_its_values() -> void:
	check(_write({"mode": 4})["ok"], "WILD lands")
	var written := _write({"mode": 2})
	check(written.get("code") == "INVALID_VALUE", "2 refused: %s" % written)


func test_a_type_for_an_existing_file_is_ignored_with_a_warning() -> void:
	_reset(HOLD, HOLD_TEXT)
	var params := {"file_path": HOLD, "type": "Resource", "properties": {"speed": 2.0}}
	var written := GodotDevResourceWrite.write(params, Toolkit.readers())
	var warnings: Array = written["data"]["warnings"] if written["ok"] else []
	check("\n".join(warnings).contains("ignored type 'Resource'"), "warned: %s" % written)


## Writes the properties to a fresh copy of the hold resource.
func _write(properties: Dictionary) -> Dictionary:
	_reset(HOLD, HOLD_TEXT)
	return GodotDevResourceWrite.write(
		{"file_path": HOLD, "properties": properties}, Toolkit.readers()
	)


## Writes the properties to a fresh material holding the text.
func _write_material(text: String, properties: Dictionary) -> Dictionary:
	_reset(MATERIAL, text)
	return GodotDevResourceWrite.write(
		{"file_path": MATERIAL, "properties": properties}, Toolkit.readers()
	)


func _reset(path: String, text: String) -> void:
	var file := FileAccess.open(path, FileAccess.WRITE)
	file.store_string(text)
	file.close()
