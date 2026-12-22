extends RefCounted
## One piece of the placement audit: a mesh, a MultiMesh copy or a mesh island, where it stands.

const GodotCliPlacementMount := preload("res://godot_cli_tools/placement_mount.gd")
const GodotCliPlacementShape := preload("res://godot_cli_tools/placement_shape.gd")

## Faces one ray passes at most while it looks for the way out of a shape.
const MAX_PASSED := 16
## How far past a face a ray starts again.
const PAST := 0.0001

## Where the piece is from the scene's root, as the report names it.
var path := ""
## Its mount: one of GodotCliPlacementMount.CHECKS' names.
var mount := &"none"
## Its geometry, shared by every piece of one mesh.
var shape: GodotCliPlacementShape
## From the shape's space to the world.
var to_world := Transform3D.IDENTITY
## Its bounds in the world.
var bounds := AABB()
## The parent its islands may form a unit under, 0 for a piece that is no island.
var island_parent := 0
## Pieces of one unit are one thing, so they never clip each other.
var unit := 0
## The physics bodies that are the piece's own.
var bodies: Array[RID] = []

var _to_shape := Transform3D.IDENTITY


## Stands the shape in the world, the mesh's own transform given.
func place(of: GodotCliPlacementShape, mesh_to_world: Transform3D) -> void:
	shape = of
	to_world = mesh_to_world * of.to_mesh
	_to_shape = to_world.affine_inverse()
	bounds = to_world * of.bounds


## Whether the audit gives the piece this part: GodotCliPlacementMount's FLOATS, CLIPS or HOLDS.
func does(part: int) -> bool:
	return (GodotCliPlacementMount.CHECKS[mount] & part) != 0


## The first face from one point to another in the world: its `distance`, `position`, and whether it
## `is_back`, met from behind. Empty when none is met.
func cast(from: Vector3, to: Vector3) -> Dictionary:
	var hit := shape.cast(_to_shape * from, _to_shape * to)
	if hit.is_empty():
		return {}
	var position: Vector3 = to_world * (hit.position as Vector3)
	return {"distance": from.distance_to(position), "position": position, "is_back": hit.is_back}


## How deep a point is inside the piece's closed shape: the shortest way out along the shape's own
## axes. 0 outside it, or where any way out is open or longer than `reach`.
func depth_at(point: Vector3, reach: float) -> float:
	var least := reach
	for axis: Vector3 in [to_world.basis.x, to_world.basis.y, to_world.basis.z]:
		for way: Vector3 in [axis.normalized(), -axis.normalized()]:
			var out := _way_out(point, way, reach)
			if is_zero_approx(out):
				return 0.0
			least = minf(least, out)
	return least


## The distance to the face where a ray leaves the shape it started in; 0 when it started outside.
## A face it enters through on the way belongs to a part overlapping the first, and is left again.
func _way_out(point: Vector3, way: Vector3, reach: float) -> float:
	var end := point + way * reach
	var from := point
	var entered := 0
	for _passed: int in MAX_PASSED:
		var hit := cast(from, end)
		if hit.is_empty():
			return 0.0
		var position: Vector3 = hit.position
		if not hit.is_back:
			entered += 1
		elif entered == 0:
			return point.distance_to(position)
		else:
			entered -= 1
		from = position + way * PAST
	return 0.0
