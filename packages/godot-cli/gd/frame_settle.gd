extends RefCounted
## Waits for a frame's picture to stop changing. Every `every` frames it reads the frame back
## box-averaged into `block` px blocks (on the GPU, into a small SubViewport of its own) and compares
## it with the last sample, as the mean luma change and the mean chroma change over its blocks
## (0-255). The picture has settled once `steady` samples in a row moved less than `luma` and
## `chroma`; `cap` frames after the lead bound the wait.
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

## The settle's tuning: block size, frames between samples, steps under which a sample is steady,
## the steady samples in a row that end the wait, and the frame cap.
var block := 48
var every := 10
var luma := 0.5
var chroma := 0.75
var steady := 2
var cap := 150

var _sampler := SubViewport.new()


## Samples frame's picture through a SubViewport added beside it; tuning overrides the defaults by
## name (block, every, luma, chroma, steady, cap).
func _init(frame: SubViewport, tuning: Dictionary) -> void:
	for key: String in tuning:
		set(key, tuning[key])
	_sampler.name = "GodotCliSettle"
	_sampler.size = Vector2i(maxi(1, frame.size.x / block), maxi(1, frame.size.y / block))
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


## The mean luma change and mean chroma change from a to b (RGB8 bytes), each 0-255: luma by
## Rec. 709, chroma the length of the move in (B - Y, R - Y).
static func change(a: PackedByteArray, b: PackedByteArray) -> Vector2:
	var moved_luma := 0.0
	var moved_chroma := 0.0
	for i: int in range(0, a.size(), 3):
		var dr := float(b[i] - a[i])
		var dg := float(b[i + 1] - a[i + 1])
		var db := float(b[i + 2] - a[i + 2])
		var dy := 0.2126 * dr + 0.7152 * dg + 0.0722 * db
		moved_luma += absf(dy)
		moved_chroma += Vector2(db - dy, dr - dy).length()
	var pixels := maxf(1.0, a.size() / 3.0)
	return Vector2(moved_luma / pixels, moved_chroma / pixels)


## Waits `least` frames, then until the picture settles or `cap` more frames pass; returns
## {"frames": frames waited, "steady": whether it settled, "moved": the last sample's
## [luma, chroma], or [] when it took none}.
func wait(tree: SceneTree, least: int) -> Dictionary:
	for _frame: int in least:
		await tree.process_frame
	var frames := least
	var run := 0
	var moved: Array = []
	var last := await _sample()
	while frames < least + cap and run < steady:
		var step := mini(every, least + cap - frames)
		for _frame: int in step:
			await tree.process_frame
		frames += step
		var now := await _sample()
		var step_moved := change(last, now)
		moved = [step_moved.x, step_moved.y]
		last = now
		run = run + 1 if step_moved.x < luma and step_moved.y < chroma else 0
	return {"frames": frames, "steady": run >= steady, "moved": moved}


func _sample() -> PackedByteArray:
	_sampler.render_target_update_mode = SubViewport.UPDATE_ONCE
	await RenderingServer.frame_post_draw
	var image := _sampler.get_texture().get_image()
	image.convert(Image.FORMAT_RGB8)
	return image.get_data()
