extends RefCounted
## Collects the placement audit's pieces from a built scene, and the physics bodies whose mount says
## how they count.
##
## A mesh is one piece when it is authored: it has a resource path, several nodes draw it, or an
## imported model holds it. A mesh that code built is one piece per island. Each MultiMesh copy is a
## piece, and so are a GridMap's cells and a CSG shape, both structure unless marked.

const GodotCliPlacementIslands := preload("res://godot_cli_tools/placement_islands.gd")
const GodotCliPlacementMount := preload("res://godot_cli_tools/placement_mount.gd")
const GodotCliPlacementPiece := preload("res://godot_cli_tools/placement_piece.gd")
const GodotCliPlacementShape := preload("res://godot_cli_tools/placement_shape.gd")

const MODEL_FILES: Array[String] = ["glb", "gltf", "blend", "fbx", "obj"]
## The numbers of a copy's transform in a MultiMesh's buffer.
const TRANSFORM_FLOATS := 12

## Every piece drawn, in the scene's order.
var pieces: Array[GodotCliPlacementPiece] = []
## Bodies marked water or unseen, which hold nothing up.
var ignored_bodies: Array[RID] = []
## Bodies marked ground, which bury what lies under them.
var ground_bodies: Array[RID] = []
## Why the scene can't be audited; empty while it can.
var error := ""

var _scene: Node
var _wide: float
var _drawn_by: Dictionary[Mesh, int] = {}
var _shapes: Dictionary[Mesh, GodotCliPlacementShape] = {}
var _models: Array[AABB] = []


## Collects from scene, where a piece or a model wider than `wide` is structure.
func _init(scene: Node, wide: float) -> void:
	_scene = scene
	_wide = wide
	for node: Node in [scene] + scene.find_children("*", "MeshInstance3D", true, false):
		if node is MeshInstance3D and (node as MeshInstance3D).mesh != null:
			var mesh := (node as MeshInstance3D).mesh
			_drawn_by[mesh] = _drawn_by.get(mesh, 0) + 1
	_visit(scene, GodotCliBranch.new())
	# A model's parts were placed by its author, unless the model is a whole level.
	for piece: GodotCliPlacementPiece in pieces:
		if piece.unit > 0 and _is_wide(_models[piece.unit - 1]):
			piece.unit = 0


## A node's path from the scene's root. Godot numbers an unnamed node anew each run, so one is named
## by its place among its siblings instead: `Crate:child 4`. No node's own name holds a colon.
func path_of(node: Node) -> String:
	var names: Array[String] = []
	while node != null and node != _scene:
		var given := String(node.name)
		if given.begins_with("@"):
			given = "%s:child %d" % [given.get_slice("@", 1), node.get_index()]
		names.push_front(given)
		node = node.get_parent()
	return "." if names.is_empty() else "/".join(names)


func _visit(node: Node, above: GodotCliBranch) -> void:
	if node is Node3D and not (node as Node3D).visible:
		return
	var here := GodotCliBranch.new()
	here.mount = _mount_of(node, above.mount)
	here.model = above.model
	here.body = above.body
	if here.model == 0 and _is_model(node.scene_file_path):
		_models.append(AABB())
		here.model = _models.size()
	if node is CollisionObject3D:
		here.body = (node as CollisionObject3D).get_rid()
		if here.mount == &"ground":
			ground_bodies.append(here.body)
		elif here.mount in [&"water", &"unseen"]:
			ignored_bodies.append(here.body)
	if here.mount != &"unseen":
		_add_meshes(node, here)
	for child: Node in node.get_children():
		_visit(child, here)


func _mount_of(node: Node, inherited: StringName) -> StringName:
	var marks := GodotCliPlacementMount.marks(node)
	if marks.is_empty():
		return inherited
	if marks.size() == 1 and GodotCliPlacementMount.CHECKS.has(marks[0]):
		return marks[0]
	error = (
		"%s has the placement marks %s; a node takes one, of %s"
		% [path_of(node), ", ".join(marks), ", ".join(GodotCliPlacementMount.CHECKS.keys())]
	)
	return inherited


## Whether a scene file is an imported model, or inherits one.
func _is_model(file: String) -> bool:
	if file.get_extension().to_lower() in MODEL_FILES:
		return true
	if file.is_empty() or not ResourceLoader.exists(file, "PackedScene"):
		return false
	var state := (load(file) as PackedScene).get_state()
	var base := state.get_node_instance(0) if state.get_node_count() > 0 else null
	return base != null and _is_model(base.resource_path)


func _add_meshes(node: Node, here: GodotCliBranch) -> void:
	if node is GeometryInstance3D and (node as GeometryInstance3D).visibility_range_begin > 0.0:
		return
	if node is MeshInstance3D and (node as MeshInstance3D).mesh != null:
		_add_instance(node as MeshInstance3D, here)
	elif node is MultiMeshInstance3D and (node as MultiMeshInstance3D).multimesh != null:
		_add_copies(node as MultiMeshInstance3D, here)
	elif node is GridMap:
		_add_built(node as Node3D, (node as GridMap).get_meshes(), here)
	elif node is CSGShape3D and (node as CSGShape3D).is_root_shape():
		_add_built(node as Node3D, (node as CSGShape3D).get_meshes(), here)


func _add_instance(node: MeshInstance3D, here: GodotCliBranch) -> void:
	var mesh := node.mesh
	var bodies: Array[RID] = [here.body]
	for body: Node in node.find_children("*", "CollisionObject3D", true, false):
		bodies.append((body as CollisionObject3D).get_rid())
	var is_authored := not mesh.resource_path.is_empty() or _drawn_by[mesh] > 1 or here.model > 0
	# Only a prop is audited island by island.
	if is_authored or here.mount in [&"structure", &"ground", &"water"]:
		_add(path_of(node), _shape_of(mesh), node.global_transform, here).bodies = bodies
		return
	var islands := GodotCliPlacementIslands.split(mesh.get_faces())
	for index: int in islands.size():
		var path := path_of(node) + (":island %d" % index if islands.size() > 1 else "")
		var shape := GodotCliPlacementShape.new(islands[index])
		var piece := _add(path, shape, node.global_transform, here)
		piece.bodies = bodies
		piece.island_parent = node.get_parent().get_instance_id()


func _add_copies(node: MultiMeshInstance3D, here: GodotCliBranch) -> void:
	var copies := node.multimesh
	if copies.mesh == null or copies.transform_format != MultiMesh.TRANSFORM_3D:
		return
	var buffer := copies.buffer
	if buffer.is_empty() and copies.instance_count > 0:
		error = (
			(
				"%s sets its MultiMesh's copies one at a time, which a headless Godot forgets: "
				+ "run the audit with --render gpu or --render software"
			)
			% path_of(node)
		)
		return
	var shown := copies.visible_instance_count
	for index: int in copies.instance_count if shown < 0 else shown:
		var first := index * floori(buffer.size() / float(copies.instance_count))
		var rows := buffer.slice(first, first + TRANSFORM_FLOATS)
		var copy := Transform3D(
			Vector3(rows[0], rows[4], rows[8]),
			Vector3(rows[1], rows[5], rows[9]),
			Vector3(rows[2], rows[6], rows[10]),
			Vector3(rows[3], rows[7], rows[11])
		)
		var path := "%s:copy %d" % [path_of(node), index]
		_add(path, _shape_of(copies.mesh), node.global_transform * copy, here)


## Adds what a GridMap or a CSG shape builds: a transform and a mesh, by turns.
func _add_built(node: Node3D, built: Array, here: GodotCliBranch) -> void:
	var level := GodotCliBranch.new()
	level.mount = &"structure" if here.mount == &"none" else here.mount
	for index: int in range(0, built.size(), 2):
		var path := path_of(node) + (":cell %d" % [index / 2.0] if node is GridMap else "")
		var stands: Transform3D = node.global_transform * (built[index] as Transform3D)
		_add(path, _shape_of(built[index + 1] as Mesh), stands, level)


## Adds a piece, unless it is too flat or thin to be drawn at all, and returns it.
func _add(
	path: String, shape: GodotCliPlacementShape, stands: Transform3D, here: GodotCliBranch
) -> GodotCliPlacementPiece:
	var piece := GodotCliPlacementPiece.new()
	if shape.corners.is_empty() or is_zero_approx(stands.basis.determinant()):
		return piece
	piece.path = path
	piece.place(shape, stands)
	piece.mount = here.mount
	if not here.mount in [&"ground", &"water"] and _is_wide(piece.bounds):
		piece.mount = &"structure"
	piece.unit = here.model
	if here.model > 0:
		var model := _models[here.model - 1]
		_models[here.model - 1] = model.merge(piece.bounds) if model.has_surface() else piece.bounds
	pieces.append(piece)
	return piece


func _shape_of(mesh: Mesh) -> GodotCliPlacementShape:
	if not _shapes.has(mesh):
		_shapes[mesh] = GodotCliPlacementShape.new(mesh.get_faces())
	return _shapes[mesh]


func _is_wide(bounds: AABB) -> bool:
	return maxf(bounds.size.x, bounds.size.z) > _wide


## What a node passes down to those under it: its mount, the model it is in (counted from 1, 0 for
## none) and the physics body it moves with.
class GodotCliBranch:
	extends RefCounted
	var mount := &"none"
	var model := 0
	var body := RID()
