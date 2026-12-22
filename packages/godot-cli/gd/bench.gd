extends SceneTree
## godot-cli's runner for `scene bench`. Reads a JSON job from the file in $GODOT_CLI_JOB, builds
## its scene offscreen through the setup hook (capture_stage.gd), plays each clip (a segment under a
## state) in real time and times its frames, writes them as JSON to the job's `result` path, and
## quits non-zero when the bench could not run.
##
## Nothing is presented: the root viewport is taken off the window, so no vsync, compositor or
## virtual display holds a frame back (macOS presents at most 120 a second).

const GodotCliBenchClock := preload("res://godot_cli_tools/bench_clock.gd")
const GodotCliBenchLog := preload("res://godot_cli_tools/bench_log.gd")
const GodotCliCaptureStage := preload("res://godot_cli_tools/capture_stage.gd")
const GodotCliFrameSettle := preload("res://godot_cli_tools/frame_settle.gd")

## The project's rendering settings, which Godot gives the root viewport alone.
const QUALITY: Array[StringName] = [
	&"anisotropic_filtering_level",
	&"fsr_sharpness",
	&"mesh_lod_threshold",
	&"msaa_2d",
	&"msaa_3d",
	&"positional_shadow_atlas_16_bits",
	&"positional_shadow_atlas_quad_0",
	&"positional_shadow_atlas_quad_1",
	&"positional_shadow_atlas_quad_2",
	&"positional_shadow_atlas_quad_3",
	&"positional_shadow_atlas_size",
	&"scaling_3d_mode",
	&"scaling_3d_scale",
	&"screen_space_aa",
	&"texture_mipmap_bias",
	&"use_debanding",
	&"use_hdr_2d",
	&"use_occlusion_culling",
	&"use_taa",
	&"vrs_mode",
]

## The job read from $GODOT_CLI_JOB: JSON, so its values stay untyped.
var job: Dictionary = {}

var _clock: GodotCliBenchClock
var _log := GodotCliBenchLog.new()


func _initialize() -> void:
	_run.call_deferred()


func _run() -> void:
	var parsed: Variant = JSON.parse_string(
		FileAccess.get_file_as_string(OS.get_environment("GODOT_CLI_JOB"))
	)
	if not parsed is Dictionary:
		printerr("ERROR: godot-cli can't read the job in $GODOT_CLI_JOB.")
		quit(2)
		return
	job = parsed
	OS.add_logger(_log)
	_clock = GodotCliBenchClock.new(self)
	var stage := GodotCliCaptureStage.new(self)
	for setting: StringName in QUALITY:
		stage.frame.set(setting, root.get(setting))
	RenderingServer.viewport_attach_to_screen(
		root.get_viewport_rid(), Rect2(), DisplayServer.INVALID_WINDOW_ID
	)
	var result := {}
	if await stage.build(job, Vector2i(int(job.size[0]), int(job.size[1])), job.lens):
		result = await _play(stage)
	if not stage.error.is_empty():
		result = {"error": stage.error}
	_finish(result)


## Plays every clip; returns {"clips": each clip's frames, "outside": what was logged between them}.
func _play(stage: GodotCliCaptureStage) -> Dictionary:
	var settle := GodotCliFrameSettle.new(stage.frame, job.settle)
	var outside: Array[Dictionary] = []
	var clips: Array[Dictionary] = []
	var state := -1
	for clip: Dictionary in job.clips:
		_place(stage, clip.poses, 0.0)
		if int(clip.state) != state:
			state = int(clip.state)
			await stage.apply_view(job.states[state])
		await settle.wait(self, int(job.lead.first if clips.is_empty() else job.lead.each))
		_uncap()
		_clock.measure(stage.viewports())
		var warm := Time.get_ticks_usec() + int(float(job.warmup) * 1e6)
		await process_frame
		while Time.get_ticks_usec() < warm:
			await process_frame
		outside.append_array(_log.take())
		clips.append(await _time(stage, clip.poses))
		if not stage.alive():
			return {}
	outside.append_array(_log.take())
	return {"clips": clips, "outside": outside}


## Moves the camera along the poses in real time and times the frames.
func _time(stage: GodotCliCaptureStage, poses: Array) -> Dictionary:
	_clock.start()
	var started := _clock.began
	var last := float(poses.size() - 1)
	var at := 0.0
	while at < last and stage.alive():
		_place(stage, poses, at)
		await process_frame
		at = (_clock.began - started) / 1e6 * float(job.rate)
	var timed := _clock.stop()
	timed["log"] = _log.take()
	return timed


## Puts the camera at a place between two poses.
func _place(stage: GodotCliCaptureStage, poses: Array, at: float) -> void:
	var from: Dictionary = poses[int(at)]
	var to: Dictionary = poses[mini(int(at) + 1, poses.size() - 1)]
	var between := at - int(at)
	stage.place(
		_vector(from.p).lerp(_vector(to.p), between), _vector(from.f).lerp(_vector(to.f), between)
	)


## Lifts what holds a frame back; a scene or its settings may have set it again.
func _uncap() -> void:
	Engine.max_fps = 0
	OS.low_processor_usage_mode = false
	DisplayServer.window_set_vsync_mode(DisplayServer.VSYNC_DISABLED)


func _finish(result: Dictionary) -> void:
	OS.remove_logger(_log)
	if result.has("error"):
		printerr("ERROR: godot-cli: " + String(result.error))
	result["renderer"] = {
		"driver": RenderingServer.get_current_rendering_driver_name(),
		"method": RenderingServer.get_current_rendering_method(),
		"adapter": RenderingServer.get_video_adapter_name(),
	}
	result["engine"] = Engine.get_version_info().string
	var file := FileAccess.open(String(job.get("result", "")), FileAccess.WRITE)
	if file != null:
		file.store_string(JSON.stringify(result))
		file.close()
	quit(1 if result.has("error") else 0)


static func _vector(values: Array) -> Vector3:
	return Vector3(values[0], values[1], values[2])
