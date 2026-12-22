extends "res://godot_cli_tools/stage.gd"
## godot-cli's stage runner for `scene movie`. When the job gives a `size`, WIDTHxHEIGHT, the
## movie writer records the scene's picture at that size, less any bars the project's stretch aspect
## leaves beside it. The writer takes its size from the project settings once this script is made
## and before the scene tree starts, so they hold the movie's size only in between: of the project's
## scripts, only an autoload's _init can see it.

const WIDTH := "display/window/size/window_width_override"
const HEIGHT := "display/window/size/window_height_override"
const MODE := "display/window/stretch/mode"

var _own_settings: Dictionary[String, Variant] = {}


func _init() -> void:
	var text := FileAccess.get_file_as_string(OS.get_environment("GODOT_CLI_JOB"))
	var parsed: Variant = JSON.parse_string(text)
	if not parsed is Dictionary or not (parsed as Dictionary).has("size"):
		return
	var asked := String(parsed.size).split_floats("x")
	var size := _picture_size(Vector2(asked[0], asked[1]))
	_lend(WIDTH, size.x)
	_lend(HEIGHT, size.y)
	if ProjectSettings.get_setting_with_override(MODE) == "viewport":
		# The writer ignores the size overrides in this mode.
		_lend(MODE, "canvas_items")


func _initialize() -> void:
	for setting: String in _own_settings:
		ProjectSettings.set_setting(setting, _own_settings[setting])
	if _own_settings.has(MODE):
		root.content_scale_mode = Window.CONTENT_SCALE_MODE_VIEWPORT
	super()


func _lend(setting: String, value: Variant) -> void:
	_own_settings[setting] = ProjectSettings.get_setting(setting)
	ProjectSettings.set_setting(setting, value)


## The part of a window of size `window` that the project's picture fills: Window's own rule.
func _picture_size(window: Vector2) -> Vector2i:
	var base := Vector2(
		ProjectSettings.get_setting_with_override("display/window/size/viewport_width"),
		ProjectSettings.get_setting_with_override("display/window/size/viewport_height")
	)
	var mode: String = ProjectSettings.get_setting_with_override(MODE)
	var aspect: String = ProjectSettings.get_setting_with_override("display/window/stretch/aspect")
	if mode == "disabled" or base.x <= 0.0 or base.y <= 0.0:
		return Vector2i(window)
	var is_wide := window.aspect() > base.aspect()
	if is_wide and aspect in ["keep", "keep_width"]:
		return Vector2i(int(window.y * base.aspect()), int(window.y))
	if not is_wide and aspect in ["keep", "keep_height"]:
		return Vector2i(int(window.x), int(window.x / base.aspect()))
	return Vector2i(window)
