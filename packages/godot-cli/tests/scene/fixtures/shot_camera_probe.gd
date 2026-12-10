extends SceneTree
## Prints, per look, the basis gd/shot_camera.gd gives a scene shot's temporary camera and the one
## Basis.looking_at(look, Vector3.UP) gives, one CAMERA line of JSON each.

const GodotCliShotCamera := preload("res://shot_camera.gd")
const LOOKS := {
	"down nudged north": Vector3(0, -160, -1),
	"down nudged south": Vector3(0, -230, 1),
	"down nudged east": Vector3(0.1, -1000, 0),
	"straight down": Vector3(0, -1, 0),
	"straight up": Vector3(0, 1, 0),
	"down and east": Vector3(1, -1, 0),
	"level north": Vector3(0, 0, -1),
	"up and south": Vector3(0, 1, 2),
}


func _initialize() -> void:
	for name: String in LOOKS:
		var direction: Vector3 = (LOOKS[name] as Vector3).normalized()
		var basis := GodotCliShotCamera.looking(direction)
		var line := {"name": name, "x": _array(basis.x), "y": _array(basis.y), "z": _array(basis.z)}
		if not is_equal_approx(absf(direction.y), 1.0):
			line["reference"] = _array(Basis.looking_at(direction, Vector3.UP).y)
		print("CAMERA %s" % JSON.stringify(line))
	quit()


func _array(vector: Vector3) -> Array[float]:
	return [vector.x, vector.y, vector.z]
