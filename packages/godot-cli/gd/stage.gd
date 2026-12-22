extends SceneTree
## godot-cli's stage runner for `scene shot`, `scene movie` and `scene trace`. Reads a JSON job
## from the file in $GODOT_CLI_JOB, instances its scene as the current scene once the autoloads are
## up, runs the job's setup script (`func setup(root: Node)`, may await) and then the job's mode.
## Writes what it did as JSON to the job's `result` path and quits (`movie` at --quit-after).

## Jobs and results are JSON, so their Dictionaries and Arrays stay untyped.

const SAMPLER_PRIORITY := 1 << 30
const GodotCliShotCamera := preload("res://godot_cli_tools/shot_camera.gd")

## The job read from $GODOT_CLI_JOB.
var job: Dictionary = {}
## What the run did, written as JSON to the job's `result` path.
var result: Dictionary = {"ok": false, "error": ""}
## The job's scene, instanced as the current scene.
var scene: Node

var _targets: Array = []
var _columns: Array = []
var _csv: FileAccess
var _frame := 0
var _time := 0.0
var _frames := 0


func _initialize() -> void:
	_run.call_deferred()


func _run() -> void:
	var text := FileAccess.get_file_as_string(OS.get_environment("GODOT_CLI_JOB"))
	var parsed: Variant = JSON.parse_string(text)
	if not parsed is Dictionary:
		printerr("ERROR: godot-cli can't read the job in $GODOT_CLI_JOB.")
		quit(2)
		return
	job = parsed
	result["renderer"] = _renderer()
	var packed := load(String(job.scene)) as PackedScene
	if packed == null:
		_fail("can't load %s as a PackedScene" % job.scene)
		return
	scene = packed.instantiate()
	root.add_child(scene)
	current_scene = scene
	await process_frame
	if not _scene_alive():
		return
	if not String(job.get("setup", "")).is_empty() and not await _setup():
		return
	match String(job.mode):
		"shot":
			await _shoot()
		"trace":
			await _trace()
		"movie":
			result["ok"] = true
			_write_result()
			return
	_write_result()
	quit(0 if result.ok else 1)


func _setup() -> bool:
	var loaded := load(String(job.setup))
	if not loaded is Script or not (loaded as Script).can_instantiate():
		_fail("can't load the setup script %s" % job.setup)
		return false
	var helper: Object = (loaded as Script).new()
	if not helper.has_method(&"setup"):
		_fail("%s has no func setup(root: Node)" % job.setup)
		return false
	if helper is Node:
		root.add_child(helper)
	await helper.call(&"setup", scene)
	await process_frame
	return _scene_alive()


func _shoot() -> void:
	var shots: Array = []
	var cameras: Array = job.get("cameras", [])
	if cameras.is_empty():
		cameras = [{"label": "current"}]
	for index: int in cameras.size():
		var spec: Dictionary = cameras[index]
		var shot := {"label": spec.label}
		var temporary: Camera3D = null
		if spec.has("path"):
			var camera := scene.get_node_or_null(NodePath(String(spec.path)))
			if camera is Camera3D or camera is Camera2D:
				camera.make_current()
			else:
				shot["error"] = "no Camera3D or Camera2D at %s" % spec.path
				shots.append(shot)
				continue
		elif spec.has("at"):
			temporary = _temporary_camera(_vector(spec.at), _vector(spec.look))
		for _settle: int in int(job.get("settle", 60)):
			await process_frame
		await RenderingServer.frame_post_draw
		if not _scene_alive():
			return
		var image := root.get_texture().get_image()
		if image.is_compressed() or image.get_format() >= Image.FORMAT_RF:
			image.linear_to_srgb()
			image.convert(Image.FORMAT_RGBA8)
		var path := String(job.dir).path_join("%02d-%s.png" % [index + 1, _slug(spec.label)])
		var saved := image.save_png(path)
		if saved != OK:
			shot["error"] = "save_png(%s) failed: %s" % [path, error_string(saved)]
		else:
			shot.merge({"path": path, "size": [image.get_width(), image.get_height()]})
			shot.merge(_luma(image))
		shots.append(shot)
		if temporary != null:
			temporary.queue_free()
	result["shots"] = shots
	result["ok"] = shots.all(func(shot: Dictionary) -> bool: return not shot.has("error"))


func _temporary_camera(at: Vector3, look: Vector3) -> Camera3D:
	var camera := Camera3D.new()
	camera.name = "GodotCliCamera"
	scene.add_child(camera)
	camera.global_position = at
	var direction := (look - at).normalized()
	if not direction.is_zero_approx():
		camera.global_basis = GodotCliShotCamera.looking(direction)
	camera.make_current()
	return camera


## Mean and standard deviation of luminance (0-255) over a grid of up to 64x64 samples.
func _luma(image: Image) -> Dictionary:
	var values: Array[float] = []
	var step_x := maxi(1, floori(image.get_width() / 64.0))
	var step_y := maxi(1, floori(image.get_height() / 64.0))
	for y: int in range(0, image.get_height(), step_y):
		for x: int in range(0, image.get_width(), step_x):
			values.append(image.get_pixel(x, y).get_luminance() * 255.0)
	var mean := 0.0
	for value: float in values:
		mean += value
	mean /= maxf(1.0, values.size())
	var spread := 0.0
	for value: float in values:
		spread += (value - mean) * (value - mean)
	return {"mean": mean, "std": sqrt(spread / maxf(1.0, values.size()))}


func _trace() -> void:
	for channel: Dictionary in job.channels:
		var node := scene.get_node_or_null(NodePath(String(channel.node)))
		if node == null:
			_fail("no node at %s under the scene root" % channel.node)
			return
		_targets.append([node, String(channel.node), String(channel.prop)])
	_csv = FileAccess.open(String(job.csv), FileAccess.WRITE)
	if _csv == null:
		_fail("can't write %s" % job.csv)
		return
	_frames = int(job.frames)
	var sampler := GodotCliSampler.new()
	sampler.physics = bool(job.physics)
	sampler.process_priority = SAMPLER_PRIORITY
	sampler.process_physics_priority = SAMPLER_PRIORITY
	sampler.on_tick = _sample
	root.add_child(sampler)
	while _frame < _frames:
		await process_frame
		if not _scene_alive():
			return
	_csv.close()
	result["columns"] = _columns
	result["ok"] = true


## One CSV row of every target's components; the first also names the columns.
func _sample(delta: float) -> void:
	if _frame >= _frames or not is_instance_valid(scene):
		return
	_time += delta
	var row: Array = [str(_frame), "%.6f" % _time]
	for target: Array in _targets:
		var value: Variant = (target[0] as Node).get_indexed(NodePath(target[2]))
		var parts := _components(value, target[2])
		if _frame == 0:
			for part: Array in parts:
				var column := "%s.%s%s" % [target[1], target[2], part[0]]
				_columns.append({"name": column, "wrap": part[2]})
		for part: Array in parts:
			row.append("%.6f" % part[1])
	if _frame == 0:
		var names := _columns.map(func(column: Dictionary) -> String: return column.name)
		_csv.store_line(",".join(PackedStringArray(["frame", "time"] + names)))
	_csv.store_line(",".join(PackedStringArray(row)))
	_frame += 1


## [suffix, value, wrap period or 0] for each numeric component of a sampled value.
func _components(value: Variant, prop: String) -> Array:
	# A sub-path (rotation:y) wraps as its property does.
	var base := prop.get_slice(":", 0)
	var turn := TAU if base.ends_with("rotation") else 0.0
	var period := 360.0 if base.ends_with("rotation_degrees") else turn
	var parts: Array = [[" (unsupported %s)" % type_string(typeof(value)), NAN, 0.0]]
	match typeof(value):
		TYPE_FLOAT, TYPE_INT, TYPE_BOOL:
			parts = [["", float(value), period]]
		TYPE_VECTOR2, TYPE_VECTOR2I:
			parts = _axes(value, "xy", period)
		TYPE_VECTOR3, TYPE_VECTOR3I:
			parts = _axes(value, "xyz", period)
		TYPE_VECTOR4, TYPE_VECTOR4I:
			parts = _axes(value, "xyzw", 0.0)
		TYPE_COLOR:
			parts = _axes(value, "rgba", 0.0)
		TYPE_QUATERNION:
			parts = _euler(value.get_euler())
		TYPE_BASIS:
			parts = _euler(value.orthonormalized().get_euler())
		TYPE_TRANSFORM3D:
			var angles := _euler(value.basis.orthonormalized().get_euler())
			parts = _axes(value.origin, "xyz", 0.0) + angles
		TYPE_TRANSFORM2D:
			var angle := rad_to_deg(value.get_rotation())
			parts = _axes(value.origin, "xy", 0.0) + [[".rot", angle, 360.0]]
	return parts


## [".name", component, wrap period] for each component of a vector or colour, named by the letters.
func _axes(value: Variant, names: String, period: float) -> Array:
	var parts: Array = []
	for index: int in names.length():
		parts.append([".%s" % names[index], value[index], period])
	return parts


func _euler(radians: Vector3) -> Array:
	var degrees := radians * (180.0 / PI)
	return [[".rx", degrees.x, 360.0], [".ry", degrees.y, 360.0], [".rz", degrees.z, 360.0]]


func _vector(values: Array) -> Vector3:
	return Vector3(values[0], values[1], values[2])


func _slug(label: String) -> String:
	var slug := ""
	for character: String in label:
		slug += character if character.is_valid_identifier() or character.is_valid_int() else "-"
	return slug.substr(0, 40)


func _renderer() -> Dictionary:
	return {
		"driver": RenderingServer.get_current_rendering_driver_name(),
		"method": RenderingServer.get_current_rendering_method(),
		"adapter": RenderingServer.get_video_adapter_name(),
	}


## Whether the scene is still there; fails the run when it freed itself.
func _scene_alive() -> bool:
	if is_instance_valid(scene):
		return true
	_fail("the scene was freed during the run")
	return false


func _fail(message: String) -> void:
	printerr("ERROR: godot-cli: " + message)
	result["error"] = message
	_write_result()
	quit(1)


func _write_result() -> void:
	var file := FileAccess.open(String(job.get("result", "")), FileAccess.WRITE)
	if file != null:
		file.store_string(JSON.stringify(result))


## Calls on_tick each process frame, or each physics tick when `physics` is set, after every
## other node (its priority is set high by the stage).
class GodotCliSampler:
	extends Node
	var physics := false
	var on_tick: Callable

	func _process(delta: float) -> void:
		if not physics:
			on_tick.call(delta)

	func _physics_process(delta: float) -> void:
		if physics:
			on_tick.call(delta)
