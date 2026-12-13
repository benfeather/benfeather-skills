extends SceneTree
## godot-cli's capture runner for `scene views` and `scene walk`. Reads a JSON job from the file in
## $GODOT_CLI_JOB, builds its scene offscreen through the setup hook (capture_stage.gd), runs the
## job's mode (capture_views.gd or capture_walk.gd), writes what it did as JSON to the job's
## `result` path, and quits non-zero when the run failed.

## Jobs and results are JSON, so their Dictionaries and Arrays stay untyped.

const GodotCliCaptureStage := preload("res://godot_cli_tools/capture_stage.gd")
const GodotCliCaptureViews := preload("res://godot_cli_tools/capture_views.gd")
const GodotCliCaptureWalk := preload("res://godot_cli_tools/capture_walk.gd")

## The job read from $GODOT_CLI_JOB.
var job: Dictionary = {}
## What the run did, written as JSON to the job's `result` path.
var result: Dictionary = {"ok": false, "error": ""}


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
	result["renderer"] = {
		"driver": RenderingServer.get_current_rendering_driver_name(),
		"method": RenderingServer.get_current_rendering_method(),
		"adapter": RenderingServer.get_video_adapter_name(),
	}
	var stage := GodotCliCaptureStage.new(self)
	var started := Time.get_ticks_msec()
	var size := Vector2i(int(job.size[0]), int(job.size[1]))
	if not await stage.build(job, size, job.get("lens", {})):
		_finish(stage.error)
		return
	result["built_ms"] = Time.get_ticks_msec() - started
	match String(job.mode):
		"views":
			result["shots"] = await GodotCliCaptureViews.new().run(stage, job, self)
		"walk":
			var walked: Dictionary = await GodotCliCaptureWalk.new().run(stage, job, self)
			if walked.has("error"):
				_finish(String(walked.error))
				return
			result.merge(walked)
	_finish(stage.error)


func _finish(error: String) -> void:
	if not error.is_empty():
		printerr("ERROR: godot-cli: " + error)
	result["error"] = error
	result["ok"] = error.is_empty()
	var file := FileAccess.open(String(job.get("result", "")), FileAccess.WRITE)
	if file != null:
		file.store_string(JSON.stringify(result))
		file.close()
	quit(0 if result.ok else 1)
