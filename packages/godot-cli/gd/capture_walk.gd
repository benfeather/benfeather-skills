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

const GodotCliCaptureStage := preload("res://godot_cli_tools/capture_stage.gd")
const GodotCliFrameSettle := preload("res://godot_cli_tools/frame_settle.gd")
const GodotCliGeometryMask := preload("res://godot_cli_tools/geometry_mask.gd")

## PNG encodes in flight at once; past this the walk waits for the oldest.
const SAVES_IN_FLIGHT := 12

var _saves: Array[int] = []
var _streams: Dictionary[String, FileAccess] = {}


## Walks job.frames; returns {"cuts": [{frame, drawn, settle}], "late": frames} or {"error"}. A
## first run holds walk.slack frames more at each cut once settled, so a repeat whose setup takes
## longer can still start the cut at the same frame; `late` is how far a repeat missed by.
func run(stage: GodotCliCaptureStage, job: Dictionary, tree: SceneTree) -> Dictionary:
	var walk: Dictionary = job.walk
	for stream: String in ["motion", "detail", "mask"]:
		if not String(walk.get(stream, "")).is_empty():
			_streams[stream] = FileAccess.open(String(walk[stream]), FileAccess.WRITE)
			if _streams[stream] == null:
				return {"error": "can't write %s" % walk[stream]}
	var settle := GodotCliFrameSettle.new(stage.frame, job.get("settle", {}))
	var mask: GodotCliGeometryMask = null
	if _streams.has("mask"):
		mask = GodotCliGeometryMask.new(stage.frame, stage.camera, Vector2i(stage.frame.size / 4.0))
	var starts: Array = walk.get("starts", [])
	var lead: Dictionary = job.get("lead", {})
	var cuts: Array = []
	var late := 0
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
				var least := int(lead.get("first", 30) if cuts.is_empty() else lead.get("each", 10))
				cut.settle = await settle.wait(tree, least)
				for _slack: int in int(walk.get("slack", 0)):
					await RenderingServer.frame_post_draw
			else:
				late = maxi(late, await _align(int(starts[cuts.size()])))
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
	return {"cuts": cuts, "late": late}


## Draws frames until the engine has drawn `drawn`; returns how many frames past it the engine
## already was, 0 when it reached it in time.
func _align(drawn: int) -> int:
	if Engine.get_frames_drawn() > drawn:
		return Engine.get_frames_drawn() - drawn
	while Engine.get_frames_drawn() < drawn:
		await RenderingServer.frame_post_draw
	return 0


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
