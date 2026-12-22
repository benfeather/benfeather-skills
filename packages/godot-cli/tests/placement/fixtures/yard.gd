extends Node3D
## A yard of props whose names say what the placement audit should find: Floats* float, Clips* clip
## the prop of the same name ending in Other, and nothing else is wrong.

var _mesh: BoxMesh = load("res://crate.tres")


func _ready() -> void:
	_box("Floor", Vector3(0, -0.5, 0), Vector3(60, 1, 60))

	_crate("Stands", Vector3(-20, 0.5, -20))
	_crate("Stacked", Vector3(-20, 1.5, -20))
	_crate("NearlyStands", Vector3(-17, 0.54, -20))
	_crate("Tilted", Vector3(-14, 0.7, -20)).rotation.z = PI / 4
	_crate("FloatsHigh", Vector3(-11, 1.0, -20))
	_crate("FloatsBesideOther", Vector3(-8, 2.0, -20))
	_crate("FloatsBeside", Vector3(-7, 2.0, -20))
	_crate("SunkInFloor", Vector3(-4, 0.1, -20))
	_crate("Overhangs", Vector3(-1, 1.25, -20)).scale = Vector3(4, 0.5, 4)
	_crate("Post", Vector3(-1, 0.5, -20))

	_crate("Hung", Vector3(-20, 4, -15)).add_to_group(&"placement:hung")
	_crate("ClipsHung", Vector3(-17, 4, -15)).add_to_group(&"placement:hung")
	_crate("ClipsHungOther", Vector3(-17, 4.7, -14.6)).add_to_group(&"placement:hung")
	var pile := Node3D.new()
	pile.name = "Pile"
	pile.add_to_group(&"placement:contact")
	add_child(pile)
	_crate("Rubble", Vector3(-14, 0.5, -15), pile)
	_crate("MoreRubble", Vector3(-13.6, 0.5, -15), pile)
	_crate("FloatsInPile", Vector3(-11, 2, -15), pile)
	_crate("LampInPile", Vector3(-8, 4, -15), pile).add_to_group(&"placement:hung")

	_crate("ClipsInRow", Vector3(-20, 0.5, -10))
	_crate("ClipsInRowOther", Vector3(-19.2, 0.5, -10))
	_crate("ClipsMirrored", Vector3(-16, 0.5, -10)).scale = Vector3(-1, 1, 1)
	_crate("ClipsMirroredOther", Vector3(-15.2, 0.5, -10)).scale = Vector3(1, 1, -1)
	_crate("ClipsAcross", Vector3(-12, 0.5, -10)).scale = Vector3(3, 1, 0.3)
	_crate("ClipsAcrossOther", Vector3(-12, 0.5, -10)).scale = Vector3(0.3, 1, 3)
	_crate("Touches", Vector3(-7, 0.5, -10))
	_crate("TouchesOther", Vector3(-6.02, 0.5, -10))
	_box("Tiny", Vector3(-3, 0.5, -10), Vector3(0.01, 0.01, 0.01)).scale = Vector3.ONE * 100

	_crate("Buoy", Vector3(-20, 1, -5))
	_plane("Water", Vector3(-20, 1.2, -5), &"placement:water")
	_crate("FloatsOverWater", Vector3(-19, 4, -5))
	_plane("Ground", Vector3(-10, 6, -5), &"placement:ground")
	_crate("Buried", Vector3(-10, 3, -5))
	_crate("Card", Vector3(-5, 3, -5)).add_to_group(&"placement:unseen")
	_crate("FarModel", Vector3(-2, 3, -5)).visibility_range_begin = 50
	_crate("Hidden", Vector3(1, 3, -5)).visible = false

	_body("Ledge", Vector3(-20, 3, 0), _box_shape(Vector3(3, 1, 3)))
	_crate("OnLedge", Vector3(-20, 4, 0))
	var sheet := _mesh_shape()
	_body("Sheet", Vector3(-14, 3, 0), sheet)
	_crate("OnSheet", Vector3(-14, 3.5, 0))
	_crate("FloatsUnderSheet", Vector3(-14, 2.6, 0)).scale = Vector3(0.5, 0.5, 0.5)
	_body("Ghost", Vector3(-9, 3, 0), _box_shape(Vector3(3, 1, 3))).add_to_group(
		&"placement:unseen"
	)
	_crate("FloatsOverGhost", Vector3(-9, 4, 0))
	var rug := _crate("FloatsWithOwnBody", Vector3(-4, 2, 0))
	rug.scale = Vector3(1, 0.01, 1)
	_body("RugBody", Vector3(-4, 2, 0), _box_shape(Vector3(1, 0.01, 1)), rug)
	var hills := HeightMapShape3D.new()
	_body("Hills", Vector3(5, 5, 0), hills).add_to_group(&"placement:ground")
	_crate("BuriedInHills", Vector3(5, 4.4, 0)).scale = Vector3(0.6, 0.6, 0.6)

	var slab := CSGBox3D.new()
	slab.name = "Slab"
	slab.position = Vector3(11, 3, -20)
	add_child(slab)
	_crate("OnSlab", Vector3(0, 1, 0), slab)
	_crate("FloatsBySlab", Vector3(4, 0, 0), slab)
	_tiles()

	var model := _model("Model")
	_crate("Seat", Vector3(10, 0.5, -10), model)
	_crate("Leg", Vector3(10.2, 0.5, -10), model)
	var level := _model("Level")
	_crate("ClipsInLevel", Vector3(5, 0.5, 20), level)
	_crate("ClipsInLevelOther", Vector3(5.2, 0.5, 20), level)
	_crate("FarEnd", Vector3(25, 0.5, 20), level)

	_copies()
	_islands()


func _crate(title: String, at: Vector3, under: Node = self) -> MeshInstance3D:
	var crate := MeshInstance3D.new()
	crate.name = title
	crate.mesh = _mesh
	crate.position = at
	under.add_child(crate)
	return crate


func _box(title: String, at: Vector3, size: Vector3) -> MeshInstance3D:
	var box := _crate(title, at)
	box.mesh = BoxMesh.new()
	(box.mesh as BoxMesh).size = size
	return box


func _plane(title: String, at: Vector3, mark: StringName) -> void:
	var plane := _crate(title, at)
	plane.mesh = PlaneMesh.new()
	plane.add_to_group(mark)


func _box_shape(size: Vector3) -> BoxShape3D:
	var shape := BoxShape3D.new()
	shape.size = size
	return shape


func _mesh_shape() -> ConcavePolygonShape3D:
	var shape := ConcavePolygonShape3D.new()
	shape.set_faces(PlaneMesh.new().get_faces())
	return shape


func _body(title: String, at: Vector3, shape: Shape3D, under: Node = self) -> StaticBody3D:
	var body := StaticBody3D.new()
	body.name = title
	var collider := CollisionShape3D.new()
	collider.shape = shape
	body.add_child(collider)
	under.add_child(body)
	body.global_position = at
	return body


## A node standing for an imported model's instance.
func _model(title: String) -> Node3D:
	var model := Node3D.new()
	model.name = title
	model.scene_file_path = "res://%s.glb" % title
	add_child(model)
	return model


## One GridMap cell high above the floor, with a crate on it.
func _tiles() -> void:
	var library := MeshLibrary.new()
	library.create_item(0)
	library.set_item_mesh(0, _mesh)
	var tiles := GridMap.new()
	tiles.name = "Tiles"
	tiles.mesh_library = library
	tiles.cell_size = Vector3.ONE
	add_child(tiles)
	tiles.set_cell_item(Vector3i(10, 4, -5), 0)
	_crate("OnTile", Vector3(10.5, 5.5, -4.5))


## Two copies: the second floats.
func _copies() -> void:
	var node := MultiMeshInstance3D.new()
	node.name = "Copies"
	node.multimesh = MultiMesh.new()
	node.multimesh.transform_format = MultiMesh.TRANSFORM_3D
	node.multimesh.mesh = _mesh
	node.multimesh.instance_count = 2
	node.multimesh.buffer = PackedFloat32Array(
		[1, 0, 0, -20, 0, 1, 0, 0.5, 0, 0, 1, 10, 1, 0, 0, -15, 0, 1, 0, 2, 0, 0, 1, 10]
	)
	add_child(node)


## One code-built mesh: a table of two islands standing on the floor, one deep in the other, and a
## block that floats.
func _islands() -> void:
	var tool := SurfaceTool.new()
	for block: AABB in [
		AABB(Vector3(-10, 0, 10), Vector3(0.4, 1, 0.4)),
		AABB(Vector3(-11, 0.8, 9), Vector3(2.4, 0.3, 2.4)),
		AABB(Vector3(-5, 2, 10), Vector3(1, 1, 1)),
	]:
		var box := BoxMesh.new()
		box.size = block.size
		tool.append_from(box, 0, Transform3D(Basis.IDENTITY, block.get_center()))
	var node := MeshInstance3D.new()
	node.name = "Merged"
	node.mesh = tool.commit()
	add_child(node)
