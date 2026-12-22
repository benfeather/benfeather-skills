extends RefCounted
## A setup hook that scatters unnamed crates over a floor from the audit's seed.


func setup(scene: Node) -> void:
	var random := RandomNumberGenerator.new()
	random.seed = OS.get_environment("GODOT_CLI_SEED").to_int()
	var floor_mesh := BoxMesh.new()
	floor_mesh.size = Vector3(40, 1, 40)
	_add(scene, floor_mesh, Vector3(0, -0.5, 0))
	var crate: BoxMesh = load("res://crate.tres")
	for _index: int in 200:
		var at := Vector3(random.randf_range(-15, 15), 0, random.randf_range(-15, 15))
		at.y = 0.5 if random.randf() < 0.8 else random.randf_range(0.6, 3.0)
		_add(scene, crate, at).rotation.y = random.randf() * TAU


func _add(scene: Node, mesh: Mesh, at: Vector3) -> MeshInstance3D:
	var node := MeshInstance3D.new()
	node.mesh = mesh
	node.position = at
	scene.add_child(node)
	return node
