extends RefCounted
## Waits for a frame's picture to stop changing. Every `every` frames it reads the frame back
## box-averaged into `block` px blocks (on the GPU, into a small SubViewport of its own) and compares
## it with the last sample, as the mean luma change and the mean chroma change over its blocks
## (0-255). The picture has settled once `steady` samples in a row moved less than `luma` and
## `chroma` and it is not drifting; `cap` frames after the lead bound the wait.
##
## A drift is the whole picture moving one way, too slowly for one step to show: auto exposure or
## GI catching up after the light changes. Over the last `steady` steps its net luma change passes
## `drift` and is most of the change there is, where real motion's cancels out. A drift ends by
## itself, so a picture that only drifts may run on to DRIFT_CAPS times the cap.
##
## Blocks this coarse average out what never stops moving (foliage in wind, water, cloud shadows)
## while a picture still catching up (TAA history, GI, auto exposure, streaming) moves them by more.

const BOX_SHADER := """
shader_type canvas_item;
uniform sampler2D frame : filter_nearest;
uniform int block = 48;
void fragment() {
	ivec2 origin = ivec2(FRAGCOORD.xy) * block;
	vec3 sum = vec3(0.0);
	for (int y = 0; y < block; y++) {
		for (int x = 0; x < block; x++) {
			sum += texelFetch(frame, origin + ivec2(x, y), 0).rgb;
		}
	}
	COLOR = vec4(sum / float(block * block), 1.0);
}
"""

## How many caps a picture that is only drifting may take to settle.
const DRIFT_CAPS := 4

## The settle's tuning: block size, frames between samples, steps under which a sample is steady,
## the net luma change over the last `steady` steps that is a drift, the steady samples in a row
## that end the wait, and the frame cap.
var block := 48
var every := 10
var luma := 0.5
var chroma := 0.75
var drift := 0.1
var steady := 2
var cap := 150

var _sampler := SubViewport.new()


## Samples frame's picture through a SubViewport added beside it; tuning overrides the defaults by
## name (block, every, luma, chroma, drift, steady, cap).
func _init(frame: SubViewport, tuning: Dictionary) -> void:
	for key: String in tuning:
		set(key, tuning[key])
	_sampler.name = "GodotCliSettle"
	_sampler.size = Vector2i(frame.size / float(block)).maxi(1)
	_sampler.render_target_update_mode = SubViewport.UPDATE_DISABLED
	var shader := Shader.new()
	shader.code = BOX_SHADER
	var box := ShaderMaterial.new()
	box.shader = shader
	box.set_shader_parameter("frame", frame.get_texture())
	box.set_shader_parameter("block", block)
	var cover := ColorRect.new()
	cover.material = box
	cover.size = Vector2(_sampler.size)
	_sampler.add_child(cover)
	frame.add_sibling(_sampler)


## The mean luma change, mean chroma change and net luma change (signed: brighter is positive) from
## a to b (RGB8 bytes), each on a scale of 0-255: luma by Rec. 709, chroma the length of the move in
## (B - Y, R - Y).
static func change(a: PackedByteArray, b: PackedByteArray) -> Vector3:
	var moved := Vector3.ZERO
	for i: int in range(0, a.size(), 3):
		var dr := float(b[i] - a[i])
		var dg := float(b[i + 1] - a[i + 1])
		var db := float(b[i + 2] - a[i + 2])
		var dy := 0.2126 * dr + 0.7152 * dg + 0.0722 * db
		moved += Vector3(absf(dy), Vector2(db - dy, dr - dy).length(), dy)
	return moved / maxf(1.0, a.size() / 3.0)


## Waits `least` frames, then until the picture settles or `cap` more frames pass (DRIFT_CAPS times
## as many while it only drifts); returns {"frames": frames waited, "steady": whether it settled,
## "moved": the last sample's [luma, chroma], or [] when it took none, "drifting": whether it was
## still drifting at the end}.
func wait(tree: SceneTree, least: int) -> Dictionary:
	for _frame: int in least:
		await tree.process_frame
	var frames := least
	var limit := least + cap
	var run := 0
	var moved: Array = []
	var drifting := false
	var samples: Array[PackedByteArray] = [await _sample()]
	while frames < limit and run < steady:
		var step := mini(every, limit - frames)
		for _frame: int in step:
			await tree.process_frame
		frames += step
		samples.append(await _sample())
		if samples.size() > steady + 1:
			samples.pop_front()
		var last := change(samples[-2], samples[-1])
		var recent := change(samples[0], samples[-1])
		moved = [last.x, last.y]
		drifting = absf(recent.z) > maxf(drift, recent.x / 2.0)
		var quiet := last.x < luma and last.y < chroma and not drifting
		run = run + 1 if quiet else 0
		if frames == limit and (drifting or quiet):
			limit = mini(limit + every, least + cap * DRIFT_CAPS)
	return {"frames": frames, "steady": run >= steady, "moved": moved, "drifting": drifting}


func _sample() -> PackedByteArray:
	_sampler.render_target_update_mode = SubViewport.UPDATE_ONCE
	await RenderingServer.frame_post_draw
	var image := _sampler.get_texture().get_image()
	image.convert(Image.FORMAT_RGB8)
	return image.get_data()
