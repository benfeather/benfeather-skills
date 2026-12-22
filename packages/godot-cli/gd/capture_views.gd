extends RefCounted
## `scene views`' engine side: for each view of the job, places the camera, applies the view
## through the setup hook, waits for the picture to settle (frame_settle.gd), optionally times the
## GPU, then saves the frame as <dir>/<name>.png. The PNGs encode on worker threads while the next
## view settles.

const GodotCliCaptureStage := preload("res://godot_cli_tools/capture_stage.gd")
const GodotCliFrameSettle := preload("res://godot_cli_tools/frame_settle.gd")
const GodotCliPictureLuma := preload("res://godot_cli_tools/picture_luma.gd")

## Frames the GPU's time is averaged over, once a view has settled.
const GPU_FRAMES := 60


## Shoots every view in job.views; returns each shot's record, in order.
func run(stage: GodotCliCaptureStage, job: Dictionary, tree: SceneTree) -> Array:
	var settle := GodotCliFrameSettle.new(stage.frame, job.get("settle", {}))
	var lead: Dictionary = job.get("lead", {})
	var shots: Array = []
	var saves: Array[int] = []
	for index: int in job.views.size():
		var view: Dictionary = job.views[index]
		if view.at != null:
			stage.place(_vector(view.at), _vector(view.forward))
		stage.camera.fov = float(view.fov)
		await stage.apply_view(view.view)
		var least := int(lead.get("first", 30)) if index == 0 else int(lead.get("each", 10))
		var settled := await settle.wait(tree, least)
		if not stage.alive():
			break
		var shot := {"name": view.name, "settle": settled}
		if bool(job.get("gpu", false)):
			shot["gpu_ms"] = await _gpu_ms(stage)
		await RenderingServer.frame_post_draw
		var image := stage.read()
		var path := String(job.dir).path_join("%s.png" % view.name)
		saves.append(WorkerThreadPool.add_task(_save.bind(image, path)))
		shot.merge({"path": path, "size": [image.get_width(), image.get_height()]})
		shot.merge(GodotCliPictureLuma.stats(image))
		shots.append(shot)
	for task: int in saves:
		WorkerThreadPool.wait_for_task_completion(task)
	return shots


## The GPU's mean time to draw a frame, in ms: every viewport under the frame, over GPU_FRAMES.
## Presenting the window is no viewport's drawing, so it is not in it.
func _gpu_ms(stage: GodotCliCaptureStage) -> float:
	var rids := stage.viewports()
	for rid: RID in rids:
		RenderingServer.viewport_set_measure_render_time(rid, true)
	await RenderingServer.frame_post_draw
	var total := 0.0
	for _tick: int in GPU_FRAMES:
		await RenderingServer.frame_post_draw
		for rid: RID in rids:
			total += RenderingServer.viewport_get_measured_render_time_gpu(rid)
	for rid: RID in rids:
		RenderingServer.viewport_set_measure_render_time(rid, false)
	return total / GPU_FRAMES


static func _save(image: Image, path: String) -> void:
	var saved := image.save_png(path)
	if saved != OK:
		printerr("ERROR: godot-cli: save_png(%s) failed: %s" % [path, error_string(saved)])


static func _vector(values: Array) -> Vector3:
	return Vector3(values[0], values[1], values[2])
