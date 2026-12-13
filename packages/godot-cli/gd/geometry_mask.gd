extends RefCounted
## A small view of the same world as a camera, drawn unshaded over a transparent background with no
## sky or fog, so a pixel's alpha says whether any geometry covers it: 0 where the camera sees
## through to nothing. `scene walk`'s hole detector reads it.

var _view := SubViewport.new()
var _camera := Camera3D.new()


## A mask of size for what `seen` sees, added beside frame.
func _init(frame: SubViewport, seen: Camera3D, size: Vector2i) -> void:
	_view.name = "GodotCliGeometryMask"
	_view.size = size
	_view.transparent_bg = true
	_view.debug_draw = Viewport.DEBUG_DRAW_UNSHADED
	_view.world_3d = seen.get_world_3d()
	_view.render_target_update_mode = SubViewport.UPDATE_DISABLED
	var empty := Environment.new()
	empty.background_mode = Environment.BG_CLEAR_COLOR
	_camera.environment = empty
	_view.add_child(_camera)
	frame.add_sibling(_view)
	_camera.make_current()


## Draws the mask in the next frame, from where `seen` is then.
func aim(seen: Camera3D) -> void:
	_camera.global_transform = seen.global_transform
	_camera.fov = seen.fov
	_camera.near = seen.near
	_camera.far = seen.far
	_camera.cull_mask = seen.cull_mask
	_view.render_target_update_mode = SubViewport.UPDATE_ONCE


## The last drawn mask's bytes, RGBA8 row by row.
func read() -> PackedByteArray:
	var image := _view.get_texture().get_image()
	image.convert(Image.FORMAT_RGBA8)
	return image.get_data()
