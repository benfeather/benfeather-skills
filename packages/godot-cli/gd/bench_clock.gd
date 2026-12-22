extends RefCounted
## Times each frame for `scene bench`, from one process_frame to the next, and what the frame spent
## in process, physics and drawing. Made before the scene, so its handler is process_frame's first
## and a frame holds all the work the scene does in it.

const COUNTS: Dictionary[String, RenderingServer.ViewportRenderInfo] = {
	"draw_calls": RenderingServer.VIEWPORT_RENDER_INFO_DRAW_CALLS_IN_FRAME,
	"objects": RenderingServer.VIEWPORT_RENDER_INFO_OBJECTS_IN_FRAME,
	"primitives": RenderingServer.VIEWPORT_RENDER_INFO_PRIMITIVES_IN_FRAME,
}
const PASSES: Array[RenderingServer.ViewportRenderInfoType] = [
	RenderingServer.VIEWPORT_RENDER_INFO_TYPE_VISIBLE,
	RenderingServer.VIEWPORT_RENDER_INFO_TYPE_SHADOW,
	RenderingServer.VIEWPORT_RENDER_INFO_TYPE_CANVAS,
]
const PIPELINES: Array[Performance.Monitor] = [
	Performance.PIPELINE_COMPILATIONS_CANVAS,
	Performance.PIPELINE_COMPILATIONS_MESH,
	Performance.PIPELINE_COMPILATIONS_SURFACE,
	Performance.PIPELINE_COMPILATIONS_DRAW,
	Performance.PIPELINE_COMPILATIONS_SPECIALIZATION,
]

## When the current frame began, in microseconds.
var began := 0

var _physics_from := 0
var _draw_from := 0
var _draw_to := 0
var _recording := false
var _viewports: Array[RID] = []
var _pipelines := 0
var _frames: Dictionary[String, PackedInt64Array] = {}
var _sums: Dictionary[String, float] = {}


func _init(tree: SceneTree) -> void:
	tree.process_frame.connect(_on_process_frame)
	tree.physics_frame.connect(_on_physics_frame)
	RenderingServer.frame_pre_draw.connect(_on_frame_pre_draw)
	RenderingServer.frame_post_draw.connect(_on_frame_post_draw)


## Has the renderer time these viewports, which start() then reads.
func measure(viewports: Array[RID]) -> void:
	_viewports = viewports
	for rid: RID in viewports:
		RenderingServer.viewport_set_measure_render_time(rid, true)


## Records from the frame that has just begun; call it from process_frame.
func start() -> void:
	_frames = {"frames": [], "process": [], "physics": [], "draw": []}
	_sums = {}
	_pipelines = _compiled()
	_recording = true


## Ends the recording: each frame's microseconds, and the means of the renderer's own numbers.
func stop() -> Dictionary:
	_recording = false
	var clip: Dictionary = {"pipelines": _compiled() - _pipelines}
	clip.merge(_frames)
	for sum: String in _sums:
		clip[sum] = _sums[sum] / _frames.frames.size()
	return clip


func _on_process_frame() -> void:
	var now := Time.get_ticks_usec()
	if _recording:
		_frames.frames.append(now - began)
		_frames.process.append(_draw_from - began)
		_frames.physics.append(now - _physics_from if _physics_from > 0 else 0)
		_frames.draw.append(_draw_to - _draw_from)
		_read_renderer()
	began = now
	_physics_from = 0


func _on_physics_frame() -> void:
	if _physics_from == 0:
		_physics_from = Time.get_ticks_usec()


func _on_frame_pre_draw() -> void:
	_draw_from = Time.get_ticks_usec()


func _on_frame_post_draw() -> void:
	_draw_to = Time.get_ticks_usec()


func _read_renderer() -> void:
	_add("render_cpu_ms", RenderingServer.get_frame_setup_time_cpu())
	for rid: RID in _viewports:
		_add("render_cpu_ms", RenderingServer.viewport_get_measured_render_time_cpu(rid))
		_add("gpu_ms", RenderingServer.viewport_get_measured_render_time_gpu(rid))
		for count: String in COUNTS:
			for pass_type: RenderingServer.ViewportRenderInfoType in PASSES:
				_add(count, RenderingServer.viewport_get_render_info(rid, pass_type, COUNTS[count]))


func _add(sum: String, value: float) -> void:
	_sums[sum] = _sums.get(sum, 0.0) + value


static func _compiled() -> int:
	var total := 0
	for monitor: Performance.Monitor in PIPELINES:
		total += int(Performance.get_monitor(monitor))
	return total
