extends RefCounted
## Keeps the window of a run whose pictures godot-cli reads back small: presenting a full-size
## window to a virtual display costs the CPU more than most frames do. Only the display's window
## shrinks. The root Window isn't told, so it keeps its size, its stretch and its picture, and the
## scene sees the resolution the run asked for; only DisplayServer.window_get_size() differs.

## The largest window presented.
const SIZE := Vector2i(320, 180)
## Display servers that present no window.
const WINDOWLESS: Array[String] = ["headless", "embedded"]


## Shrinks root's window, and shrinks it again whenever the project resizes it.
static func keep(root: Window) -> void:
	if DisplayServer.get_name() in WINDOWLESS:
		return
	DisplayServer.window_set_rect_changed_callback(_untold)
	_shrink(root)
	# Deferred: a resize attaches the picture to the window after it emits the signal.
	root.size_changed.connect(_shrink.bind(root), CONNECT_DEFERRED)


static func _shrink(root: Window) -> void:
	var small := root.size.min(SIZE)
	DisplayServer.window_set_size(small)
	RenderingServer.viewport_attach_to_screen(
		root.get_viewport_rid(), Rect2(Vector2.ZERO, small), DisplayServer.MAIN_WINDOW_ID
	)


static func _untold(_rect: Rect2i) -> void:
	pass
