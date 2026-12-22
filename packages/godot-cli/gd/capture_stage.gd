extends RefCounted
## What `scene views` and `scene walk` draw: the job's scene inside FRAME, an offscreen SubViewport
## at the job's size, seen by godot-cli's own Camera3D. The window stays small, as presenting a
## full-size window to a virtual display costs more CPU a frame than most frames do. The scene is
## not the tree's current_scene, which Godot allows only for a child of the root.
##
## The project's setup hook (the job's `setup` script) puts the scene in the state to draw. Each
## of its methods is optional, and any may await:
##   mount(frame: SubViewport) -> Node   builds the project's own view inside the frame (a
##                                       post-process container and its SubViewport) and returns
##                                       the node the scene and the camera go under
##   prepare(scene: Node)                before the scene enters the tree (a seed, a clock)
##   setup(scene: Node)                  once it is in the tree (waiting for it to build)
##   apply_view(view: Dictionary, camera: Camera3D)
##                                       per view or walk state, after the camera is placed: the
##                                       state the view names (time of day) and any settling of its
##                                       own; it may move the camera for a project's own place forms

const GodotCliShotCamera := preload("res://godot_cli_tools/shot_camera.gd")

## The offscreen frame everything draws into.
var frame := SubViewport.new()
## The job's scene, once built.
var scene: Node
## godot-cli's camera, current in the frame's world.
var camera := Camera3D.new()
## Why the build or a hook failed; empty while all is well.
var error := ""

var _hook: Object
var _tree: SceneTree


func _init(tree: SceneTree) -> void:
	_tree = tree


## Builds the frame at size, the hook, the scene and the camera (near, far, fov in `lens`); false
## with `error` set when any part fails.
func build(job: Dictionary, size: Vector2i, lens: Dictionary) -> bool:
	frame.name = "GodotCliFrame"
	frame.size = size
	frame.render_target_update_mode = SubViewport.UPDATE_ALWAYS
	_tree.root.add_child(frame)
	if not _load_hook(String(job.get("setup", ""))):
		return false
	var parent: Variant = frame
	if _has(&"mount"):
		parent = await _hook.call(&"mount", frame)
		if not parent is Node or not (parent as Node).is_inside_tree():
			return _fail("the setup hook's mount() returned no Node in the tree")
	var packed := load(String(job.scene)) as PackedScene
	if packed == null:
		return _fail("can't load %s as a PackedScene" % job.scene)
	scene = packed.instantiate()
	if _has(&"prepare"):
		await _hook.call(&"prepare", scene)
	(parent as Node).add_child(scene)
	await _tree.process_frame
	if _has(&"setup"):
		await _hook.call(&"setup", scene)
		await _tree.process_frame
	if not alive():
		return false
	camera.name = "GodotCliCamera"
	camera.near = float(lens.get("near", 0.05))
	camera.far = float(lens.get("far", 4000.0))
	camera.fov = float(lens.get("fov", 75.0))
	(parent as Node).add_child(camera)
	camera.make_current()
	return true


## Puts the camera at `at` looking along `forward`, upright.
func place(at: Vector3, forward: Vector3) -> void:
	camera.global_position = at
	if not forward.is_zero_approx():
		camera.global_basis = GodotCliShotCamera.looking(forward.normalized())


## Applies a view or walk state through the hook's apply_view, when it has one.
func apply_view(view: Dictionary) -> void:
	if _has(&"apply_view"):
		await _hook.call(&"apply_view", view, camera)


## Shows the run's window, as it is at the start, or stops showing it. A shown window holds frames to
## its display's rate (120 a second on macOS), which gives work the scene does in real time, such as
## streaming, time to land. Frames that wait for no such work draw faster unshown.
func present(is_shown: bool) -> void:
	var root := _tree.root
	RenderingServer.viewport_attach_to_screen(
		root.get_viewport_rid(),
		Rect2(Vector2.ZERO, root.size) if is_shown else Rect2(),
		DisplayServer.MAIN_WINDOW_ID if is_shown else DisplayServer.INVALID_WINDOW_ID
	)


## Whether the scene is still there; sets `error` when it freed itself.
func alive() -> bool:
	if is_instance_valid(scene):
		return true
	return _fail("the scene was freed during the run")


## The frame's picture as RGB8, read back after the frame just drawn.
func read() -> Image:
	var image := frame.get_texture().get_image()
	if image.is_compressed() or image.get_format() >= Image.FORMAT_RF:
		image.linear_to_srgb()
	image.convert(Image.FORMAT_RGB8)
	return image


## The render RIDs of the frame and every SubViewport under it, for GPU timing.
func viewports() -> Array[RID]:
	var rids: Array[RID] = [frame.get_viewport_rid()]
	for node: Node in frame.find_children("*", "SubViewport", true, false):
		rids.append((node as SubViewport).get_viewport_rid())
	return rids


func _load_hook(path: String) -> bool:
	if path.is_empty():
		return true
	var loaded := load(path)
	if not loaded is Script or not (loaded as Script).can_instantiate():
		return _fail("can't load the setup script %s" % path)
	_hook = (loaded as Script).new()
	if _hook is Node:
		_tree.root.add_child(_hook as Node)
	return true


func _has(method: StringName) -> bool:
	return _hook != null and _hook.has_method(method)


func _fail(message: String) -> bool:
	error = message
	return false
