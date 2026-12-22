extends RefCounted
## `scene walk`'s engine side: draws one camera pose a frame, as godot-cli worked them out from the
## path file, the engine stepping a fixed 1/fps of game time each frame (--fixed-fps). At each cut
## (a segment's or state's first frame) the camera jumps, the hook applies the state when it
## changed, and the picture settles before recording goes on.
##
## Per frame it writes the frame as <dir>/<frame>.jpg, and appends to raw RGB8 streams read by the
## detectors: every frame shrunk 4x to `motion`; each sampled frame shrunk 2x to `detail` and its
## geometry mask (RGBA8, 4x smaller) to `mask`. `near` holds the like mask of only the geometry
## within the frame's own `near` metres of the camera, for each frame that has some.
##
## A repeat run (`starts` given) settles by frame count instead, starting each cut at the frame the
## first run did, so both runs draw the same game time. It writes only the frames whose shrunk
## picture has a channel at least `floor` (0-255) from the first run's (`against`, that run's motion
## stream): a block's mean change never exceeds its largest pixel's, so no other frame can flicker.

const GodotCliCaptureStage := preload("res://godot_cli_tools/capture_stage.gd")
const GodotCliFrameSettle := preload("res://godot_cli_tools/frame_settle.gd")
const GodotCliGeometryMask := preload("res://godot_cli_tools/geometry_mask.gd")

## Frame encodes in flight at once; past this the walk waits for the oldest.
const SAVES_IN_FLIGHT := 12
## The frames' JPEG quality, 0-1: about a fifth of the PNG's size, its loss too fine to see.
const QUALITY := 0.95

var _saves: Array[int] = []
var _streams: Dictionary[String, FileAccess] = {}
## The first run's motion stream, null in the first run itself.
var _against: FileAccess = null
var _floor := 0.0
var _written: Array[int] = []
var _near: GodotCliGeometryMask = null
var _near_frames: Array[int] = []


## Walks job.frames; returns {"cuts": [{frame, drawn, settle}], "late": frames, "written": frames,
## "near": frames} or {"error"}. A first run holds walk.slack frames more at each cut once settled,
## so a repeat whose setup takes longer can still start the cut at the same frame; `late` is how far
## a repeat missed by, and once it has, it writes no more frames, as none compares.
func run(stage: GodotCliCaptureStage, job: Dictionary, tree: SceneTree) -> Dictionary:
	var walk: Dictionary = job.walk
	for stream: String in ["motion", "detail", "mask", "near"]:
		if not String(walk.get(stream, "")).is_empty():
			_streams[stream] = FileAccess.open(String(walk[stream]), FileAccess.WRITE)
			if _streams[stream] == null:
				return {"error": "can't write %s" % walk[stream]}
	if walk.has("against"):
		_against = FileAccess.open(String(walk.against), FileAccess.READ)
		if _against == null:
			return {"error": "can't read %s" % walk.against}
		_floor = float(walk.floor)
	var settle := GodotCliFrameSettle.new(stage.frame, job.get("settle", {}))
	var mask: GodotCliGeometryMask = null
	if _streams.has("mask"):
		mask = GodotCliGeometryMask.new(stage.frame, stage.camera, Vector2i(stage.frame.size / 4.0))
	if _streams.has("near"):
		_near = GodotCliGeometryMask.new(
			stage.frame, stage.camera, Vector2i(stage.frame.size / 4.0)
		)
	var starts: Array = walk.get("starts", [])
	var lead: Dictionary = job.get("lead", {})
	var slack := int(walk.get("slack", 0))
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
				await _hold(stage, Engine.get_frames_drawn() + slack)
			else:
				var start := int(starts[cuts.size()])
				late = maxi(late, Engine.get_frames_drawn() - start)
				await _draw_until(start - slack)
				await _hold(stage, start)
			cut["drawn"] = Engine.get_frames_drawn()
			cuts.append(cut)
		if mask != null and bool(spec.sampled):
			mask.aim(stage.camera)
		var is_near := _aim_near(stage.camera, float(spec.near))
		await RenderingServer.frame_post_draw
		if not stage.alive():
			return {"error": stage.error}
		if late == 0:
			_record(stage.read(), String(walk.dir), index, bool(spec.sampled))
		if mask != null and bool(spec.sampled):
			_streams["mask"].store_buffer(mask.read())
		if is_near:
			_record_near(index)
	for task: int in _saves:
		WorkerThreadPool.wait_for_task_completion(task)
	for stream: FileAccess in _streams.values():
		stream.close()
	return {"cuts": cuts, "late": late, "written": _written, "near": _near_frames}


## Has the next frame draw the near mask of the geometry within `reach` metres of `camera`; false
## when none can be that near.
func _aim_near(camera: Camera3D, reach: float) -> bool:
	if _near == null or reach <= camera.near:
		return false
	var far := camera.far
	camera.far = minf(far, reach)
	_near.aim(camera)
	camera.far = far
	return true


func _record_near(index: int) -> void:
	var bytes := _near.read()
	if bytes.count(0) == bytes.size():
		return
	_streams["near"].store_buffer(bytes)
	_near_frames.append(index)


## Draws frames until the engine has drawn `drawn`, none once it has.
func _draw_until(drawn: int) -> void:
	while Engine.get_frames_drawn() < drawn:
		await RenderingServer.frame_post_draw


## Draws the frames a cut holds once settled, until the engine has drawn `drawn`: nothing is left to
## wait for in them, so they go unshown.
func _hold(stage: GodotCliCaptureStage, drawn: int) -> void:
	stage.present(false)
	await _draw_until(drawn)
	stage.present(true)


func _record(image: Image, dir: String, index: int, sampled: bool) -> void:
	var small := image.duplicate() as Image
	small.shrink_x2()
	if sampled and _streams.has("detail"):
		_streams["detail"].store_buffer(small.get_data())
	small.shrink_x2()
	if _against != null and not _differs(small):
		return
	_streams["motion"].store_buffer(small.get_data())
	_written.append(index)
	if _saves.size() >= SAVES_IN_FLIGHT:
		WorkerThreadPool.wait_for_task_completion(_saves.pop_front())
	_saves.append(WorkerThreadPool.add_task(_save.bind(image, dir.path_join("%05d.jpg" % index))))


## Whether the shrunk frame differs from the first run's next one enough to be flicker.
func _differs(small: Image) -> bool:
	var size := small.get_size()
	var bytes := _against.get_buffer(size.x * size.y * 3)
	var first := Image.create_from_data(size.x, size.y, false, Image.FORMAT_RGB8, bytes)
	return float(small.compute_image_metrics(first, false).max) >= _floor


static func _save(image: Image, path: String) -> void:
	var saved := image.save_jpg(path, QUALITY)
	if saved != OK:
		printerr("ERROR: godot-cli: save_jpg(%s) failed: %s" % [path, error_string(saved)])


static func _vector(values: Array) -> Vector3:
	return Vector3(values[0], values[1], values[2])
