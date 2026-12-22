extends Node3D
## A yard of boxes that hitches once, and logs an error, as the camera passes z = 0.

## How long the hitch blocks the main thread.
const HITCH_MS := 120

var _has_hitched := false


func _ready() -> void:
	add_child(DirectionalLight3D.new())
	for index: int in 40:
		var crate := MeshInstance3D.new()
		crate.mesh = BoxMesh.new()
		crate.position = Vector3(index % 8 - 4, 0, index / 8 * -2)
		add_child(crate)


func _process(_delta: float) -> void:
	var camera := get_viewport().get_camera_3d()
	if _has_hitched or camera == null or camera.global_position.z > 0:
		return
	_has_hitched = true
	OS.delay_msec(HITCH_MS)
	push_error("the yard lost a crate")
