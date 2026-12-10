extends "case.gd"
## shader_pins.gd, which drops the uniform defaults Godot pins when it saves a ShaderMaterial.

const GodotCliShaderPins := preload("res://addons/godot_cli_mcp/shader_pins.gd")
const TINT := "shader_parameter/tint"


func test_the_engine_answers_shader_defaults() -> void:
	var shader: Shader = load("res://tests/fixtures/tint.gdshader")
	var answered: Variant = RenderingServer.shader_get_parameter_default(shader.get_rid(), "offset")
	check(answered != null, "shader defaults are null: run drawn (render software), not headless")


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
		GodotCliShaderPins.MAIN: {"was": GodotCliShaderPins.MAIN, "defaults": defaults},
	}
	var asked := {TINT: Color(1, 0, 0, 1), "shader_parameter/puddles": null}
	var stripped := GodotCliShaderPins.strip(before, after, sections, asked)
	var expected := '[sub_resource type="ShaderMaterial" id="ShaderMaterial_ab12c"]\n'
	expected += "shader_parameter/x = 0.0\nshader_parameter/z = 2.0\n\n"
	expected += "[resource]\nshader_parameter/held = 0.0\n"
	expected += "shader_parameter/tint = Color(1, 0, 0, 1)\n"
	check(stripped["text"] == expected, "text:\n%s" % stripped["text"])
