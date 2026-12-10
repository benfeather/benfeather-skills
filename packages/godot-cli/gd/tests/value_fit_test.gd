extends "case.gd"
## value_fit.gd, which fits a JSON value to a declared type, with the toolkit's own readers.

const Toolkit := preload("toolkit.gd")
const GodotDevToolkitReaders := preload("res://addons/godot_dev_mcp/toolkit_readers.gd")
const GodotDevValueFit := preload("res://addons/godot_dev_mcp/value_fit.gd")
const FITTER := Toolkit.FITTER
const TRANSFORM := "Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 2, 3)"


func test_a_godot_literal_fits_its_declared_type() -> void:
	var fit := GodotDevValueFit.fit("Color(0.86, 0.8, 0.71, 1)", TYPE_COLOR, Toolkit.readers())
	check(fit["value"] == Color(0.86, 0.8, 0.71, 1), "colour literal: %s" % fit)
	fit = GodotDevValueFit.fit(TRANSFORM, TYPE_TRANSFORM3D, Toolkit.readers())
	check(fit["value"] == Transform3D(Basis(), Vector3(1, 2, 3)), "transform literal: %s" % fit)
	check(
		GodotDevValueFit.fit("red", TYPE_COLOR, Toolkit.readers())["value"] == Color.RED,
		"colour name"
	)


func test_an_untagged_dictionary_fits_by_the_declared_components() -> void:
	var colour := GodotDevValueFit.fit(
		{"r": 0.5, "g": 0.4, "b": 0.3}, TYPE_COLOR, Toolkit.readers()
	)
	check(colour["value"] == Color(0.5, 0.4, 0.3, 1), "colour: %s" % colour)
	var vector := GodotDevValueFit.fit({"x": 1, "y": 2, "z": 3}, TYPE_VECTOR3I, Toolkit.readers())
	check(vector["value"] == Vector3i(1, 2, 3), "vector3i: %s" % vector)
	var short := GodotDevValueFit.fit({"x": 1}, TYPE_VECTOR2, Toolkit.readers())
	check(not short["error"].is_empty(), "a missing component fails: %s" % short)


func test_numbers_fit_only_without_loss() -> void:
	check(
		GodotDevValueFit.fit(3.0, TYPE_INT, Toolkit.readers())["value"] is int, "whole float to int"
	)
	check(
		not GodotDevValueFit.fit(3.5, TYPE_INT, Toolkit.readers())["error"].is_empty(),
		"fraction to int fails"
	)
	check(GodotDevValueFit.fit(2, TYPE_FLOAT, Toolkit.readers())["value"] is float, "int to float")


func test_what_reads_as_another_type_fails() -> void:
	var fit := GodotDevValueFit.fit("Vector2(1, 2)", TYPE_COLOR, Toolkit.readers())
	check(fit["error"] == '"Vector2(1, 2)" isn\'t a Color', "error: %s" % fit)
	fit = GodotDevValueFit.fit("x", TYPE_INT, Toolkit.readers())
	check(fit["error"] == '"x" isn\'t an int', "the article: %s" % fit)


func test_a_tagged_wrapper_goes_to_the_toolkit() -> void:
	var readers := GodotDevToolkitReaders.new(
		func(_raw: Variant) -> Variant: return Color.BLUE, _none, Callable(FITTER, &"fit")
	)
	var fit := GodotDevValueFit.fit({"type": "Color", "r": 1}, TYPE_COLOR, readers)
	check(fit["value"] == Color.BLUE, "coerced: %s" % fit)


func test_a_packed_array_fits_element_by_element_or_fails() -> void:
	var points := [{"x": 1, "y": 2, "z": 3}, "Vector3(4, 5, 6)"]
	var fit := GodotDevValueFit.fit(points, TYPE_PACKED_VECTOR3_ARRAY, Toolkit.readers())
	var expected := PackedVector3Array([Vector3(1, 2, 3), Vector3(4, 5, 6)])
	check(fit["value"] == expected, "vectors: %s" % fit)
	check(
		(
			GodotDevValueFit.fit([1.0, 2], TYPE_PACKED_INT32_ARRAY, Toolkit.readers())["value"]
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
		var refused := GodotDevValueFit.fit(misfit[0], misfit[1], Toolkit.readers())
		check(str(refused["error"]).contains("element 0"), "%s refused: %s" % [misfit, refused])


func test_a_wrapper_that_reads_as_nothing_fails() -> void:
	var wrapper := {"type": "Resource", "path": "res://tests/gone.tres"}
	var missing := GodotDevValueFit.fit(wrapper, TYPE_OBJECT, Toolkit.readers())
	check(str(missing["error"]).contains("gone.tres doesn't load"), "missing: %s" % missing)
	var nothing := GodotDevToolkitReaders.new(
		func(_raw: Variant) -> Variant: return null, _none, Callable(FITTER, &"fit")
	)
	check(
		not GodotDevValueFit.fit({"type": "Resource"}, TYPE_OBJECT, nothing)["error"].is_empty(),
		"null"
	)
	var bad := func(_raw: Variant) -> Variant: return {"_coerce_error": "no such class"}
	var refused := GodotDevValueFit.fit(
		{"type": "X"}, TYPE_NIL, GodotDevToolkitReaders.new(bad, _none, Callable(FITTER, &"fit"))
	)
	check(refused["error"] == "no such class", "coerce error: %s" % refused)


func _none(_raw: Variant) -> String:
	return ""
