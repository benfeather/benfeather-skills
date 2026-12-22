extends Node3D
## A place whose moving things a walk must not flag, with a fault beside it (FAULT_X away) that it
## must. `place` picks it: "sway", palms in a wind that blows another way in each of the walk's two
## runs; "night", lit windows that a turning camera carries across the frame's edge; "beach",
## parasols the lens passes close by. No run is left to chance: a file the first leaves tells the
## second.

## In a folder of the checkout, which each run's own project only links to.
const RAN := "res://runs/ran"
const FAULT_X := 200.0
const WIND_SPEED := 1.7

@export var place := ""

var _swaying: Array[Node3D] = []
var _wind := 0.0
var _blinking: Node3D = null


func _ready() -> void:
	var night := place == "night"
	var world := WorldEnvironment.new()
	world.environment = Environment.new()
	world.environment.background_mode = Environment.BG_COLOR
	world.environment.background_color = (
		Color(0.01, 0.01, 0.03) if night else Color(0.45, 0.65, 0.9)
	)
	add_child(world)
	call("_build_" + place)


func _process(delta: float) -> void:
	_wind += delta
	for index: int in _swaying.size():
		_swaying[index].rotation.x = 0.5 + 0.06 * sin(_wind * WIND_SPEED + index)
	if _blinking != null:
		_blinking.visible = Engine.get_process_frames() % 7 == 0


func _build_sway() -> void:
	var is_repeat := FileAccess.file_exists(RAN)
	FileAccess.open(RAN, FileAccess.WRITE).close()
	_wind = PI / WIND_SPEED if is_repeat else 0.0
	for index: int in 10:
		var turn := TAU * index / 10
		_palm(Vector3(cos(turn), 0, sin(turn)) * (12.0 + index % 4 * 4))
	# Two faces in one place, each in front in every other strip, and the strips swapped in the
	# repeat, as faces fight. Real coplanar faces fight as the renderer rounds, or not at all.
	_quad(Vector2(3, 3), Color.WHITE, self).position = Vector3(FAULT_X, 1.7, -4)
	for strip: int in 4:
		var is_front := (strip % 2 == 0) != is_repeat
		var over := _quad(Vector2(0.75, 3), Color.DARK_RED, self)
		over.position = Vector3(FAULT_X - 1.125 + 0.75 * strip, 1.7, -3.99 if is_front else -4.01)


func _build_night() -> void:
	for index: int in 24:
		var pivot := Node3D.new()
		pivot.rotation.y = TAU * index / 24
		add_child(pivot)
		var lit := Color(1, 0.85, 0.5)
		_box(Vector3(0, 1 + index % 3 * 2, -15 - index % 5), Vector3(0.8, 2.4, 0.1), lit, pivot)
	_blinking = _box(Vector3(FAULT_X, 1.7, -8), Vector3(2, 2, 0.1), Color.WHITE, self)


func _build_beach() -> void:
	_box(Vector3(0, -0.5, 0), Vector3(500, 1, 500), Color(0.8, 0.72, 0.55), self)
	for index: int in 5:
		var side := 1.0 if index % 2 == 0 else -1.0
		var at := Vector3(side * 0.45, 0, -2.5 * index - 2)
		_box(at + Vector3.UP * 1.2, Vector3(0.06, 2.4, 0.06), Color(0.25, 0.15, 0.1), self)
		_box(at + Vector3(side * 0.8, 2.3, 0), Vector3(2, 0.05, 2), Color(0.8, 0.2, 0.2), self)
	var crate := Vector3(FAULT_X, 1, -16)
	_blinking = _box(crate, Vector3(2, 2, 2), Color(0.2, 0.2, 0.25), self)


func _palm(at: Vector3) -> void:
	_box(at + Vector3.UP * 3.5, Vector3(0.3, 7, 0.3), Color(0.35, 0.27, 0.2), self)
	for index: int in 14:
		var arm := Node3D.new()
		arm.position = at + Vector3.UP * 7
		arm.rotation.y = TAU * index / 14
		add_child(arm)
		var frond := Node3D.new()
		arm.add_child(frond)
		_swaying.append(frond)
		for leaf: int in 12:
			var blade := _quad(Vector2(1.1, 0.15), Color(0.2, 0.42, 0.13), frond)
			blade.position.z = 0.3 * leaf
			blade.rotation.x = -PI / 2


func _box(at: Vector3, size: Vector3, color: Color, parent: Node3D) -> MeshInstance3D:
	var box := BoxMesh.new()
	box.size = size
	var shown := _painted(box, color, parent)
	shown.position = at
	return shown


func _quad(size: Vector2, color: Color, parent: Node3D) -> MeshInstance3D:
	var quad := QuadMesh.new()
	quad.size = size
	return _painted(quad, color, parent)


func _painted(mesh: Mesh, color: Color, parent: Node3D) -> MeshInstance3D:
	var paint := StandardMaterial3D.new()
	paint.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	paint.cull_mode = BaseMaterial3D.CULL_DISABLED
	paint.albedo_color = color
	var shown := MeshInstance3D.new()
	shown.mesh = mesh
	shown.material_override = paint
	parent.add_child(shown)
	return shown
