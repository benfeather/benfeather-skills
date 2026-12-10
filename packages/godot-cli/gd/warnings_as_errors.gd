extends SceneTree
## Writes an override.cfg, at the path given after `--`, that raises every GDScript warning the
## project leaves at Warn to Error. godot-cli verify uses it so the type check fails on warnings.

const WARNINGS_PREFIX := "debug/gdscript/warnings/"
const LEVEL_WARN := 1
const LEVEL_ERROR := 2


func _init() -> void:
	var lines: PackedStringArray = ["[debug]", ""]
	for property: Dictionary in ProjectSettings.get_property_list():
		var key: String = property["name"]
		var level: Variant = ProjectSettings.get_setting(key)
		if key.begins_with(WARNINGS_PREFIX) and level is int and level == LEVEL_WARN:
			lines.append("%s=%d" % [key.trim_prefix("debug/"), LEVEL_ERROR])

	var file := FileAccess.open(OS.get_cmdline_user_args()[0], FileAccess.WRITE)
	if file == null:
		printerr("Could not write override: ", error_string(FileAccess.get_open_error()))
		quit(1)
		return
	file.store_string("\n".join(lines) + "\n")
	quit()
