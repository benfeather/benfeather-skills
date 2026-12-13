extends RefCounted
## `scene walk`'s engine side: draws one camera pose a frame, as godot-cli worked them out from the
## path file, the engine stepping a fixed 1/fps of game time each frame (--fixed-fps). At each cut
## (a segment's or state's first frame) the camera jumps, the hook applies the state when it
## changed, and the picture settles before recording goes on.
##
## Per frame it writes the frame as <dir>/<frame>.png (when the job saves frames), and appends to
## raw RGB8 streams read by the detectors: every frame shrunk 4x to `motion`; each sampled frame
## shrunk 2x to `detail` and its geometry mask (RGBA8, 4x smaller) to `mask`. A repeat run
## (`starts` given) settles by frame count instead, starting each cut at the frame the first run
## did, so both runs draw the same game time.

const CaptureStage := preload("res://godot_cli_tools/capture_stage.gd")
const FrameSettle := preload("res://godot_cli_tools/frame_settle.gd")
const GeometryMask := preload("res://godot_cli_tools/geometry_mask.gd")

## PNG encodes in flight at once; past this the walk waits for the oldest.
const SAVES_IN_FLIGHT := 12

var _saves: Array[int] = []
var _streams: Dictionary[String, FileAccess] = {}


## Walks job.frames; returns {"cuts": [{frame, drawn, settle}], "aligned": bool} or {"error"}.
func run(stage: CaptureStage, job: Dictionary, tree: SceneTree) -> Dictionary:
	var walk: Dictionary = job.walk
	for stream: String in ["motion", "detail", "mask"]:
		if not String(walk.get(stream, "")).is_empty():
			_streams[stream] = FileAccess.open(String(walk[stream]), FileAccess.WRITE)
			if _streams[stream] == null:
				return {"error": "can't write %s" % walk[stream]}
	var settle := FrameSettle.new(stage.frame, job.get("settle", {}))
	var mask: GeometryMask = null
	if _streams.has("mask"):
		mask = GeometryMask.new(stage.frame, stage.camera, stage.frame.size / 4)
	var starts: Array = walk.get("starts", [])
	var cuts: Array = []
	var aligned := true
	var state := -1
	for index: int in walk.frames.size():
		var spec: Dictionary = walk.frames[index]
		stage.place(_vector(spec.p), _vector(spec.f))
		if int(spec.state) != state:
			state = int(spec.state)
			await stage.apply_view(walk.states[state])
		if bool(spec.cut):
			var cut := {"frame": index, "settle": {}}
			if starts.is_empty():
				cut.settle = await settle.wait(tree, int(job.get("lead", {}).get("each", 10)))
			else:
				aligned = await _align(int(starts[cuts.size()])) and aligned
			cut["drawn"] = Engine.get_frames_drawn()
			cuts.append(cut)
		if mask != null and bool(spec.sampled):
			mask.aim(stage.camera)
		await RenderingServer.frame_post_draw
		if not stage.alive():
			return {"error": stage.error}
		_record(stage.read(), String(walk.get("dir", "")), index, bool(spec.sampled))
		if mask != null and bool(spec.sampled):
			_streams["mask"].store_buffer(mask.read())
	for task: int in _saves:
		WorkerThreadPool.wait_for_task_completion(task)
	for stream: FileAccess in _streams.values():
		stream.close()
	return {"cuts": cuts, "aligned": aligned}


## Draws frames until the engine has drawn `drawn`; false when it was already past it.
func _align(drawn: int) -> bool:
	if Engine.get_frames_drawn() > drawn:
		return false
	while Engine.get_frames_drawn() < drawn:
		await RenderingServer.frame_post_draw
	return true


func _record(image: Image, dir: String, index: int, sampled: bool) -> void:
	if not dir.is_empty():
		if _saves.size() >= SAVES_IN_FLIGHT:
			WorkerThreadPool.wait_for_task_completion(_saves.pop_front())
		var path := dir.path_join("%05d.png" % index)
		_saves.append(WorkerThreadPool.add_task(_save.bind(image.duplicate(), path)))
	if sampled and _streams.has("detail"):
		var detail := image.duplicate() as Image
		detail.shrink_x2()
		_streams["detail"].store_buffer(detail.get_data())
	if _streams.has("motion"):
		image.shrink_x2()
		image.shrink_x2()
		_streams["motion"].store_buffer(image.get_data())


static func _save(image: Image, path: String) -> void:
	var saved := image.save_png(path)
	if saved != OK:
		printerr("ERROR: godot-cli: save_png(%s) failed: %s" % [path, error_string(saved)])


static func _vector(values: Array) -> Vector3:
	return Vector3(values[0], values[1], values[2])
