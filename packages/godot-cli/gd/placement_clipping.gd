extends RefCounted
## The placement audit's clipping check: two props clip when a point of one is deep in the other's
## closed shape.

const GodotCliPlacementGrid := preload("res://godot_cli_tools/placement_grid.gd")
const GodotCliPlacementMount := preload("res://godot_cli_tools/placement_mount.gd")
const GodotCliPlacementPiece := preload("res://godot_cli_tools/placement_piece.gd")

## The farthest way out of a shape the audit follows.
const REACH := 6.0

var _grid: GodotCliPlacementGrid
var _least: float


## Finds the pairs in grid that clip deeper than `least`.
func _init(grid: GodotCliPlacementGrid, least: float) -> void:
	_grid = grid
	_least = least


## The findings of a piece against those after it in the scene.
func check(piece: GodotCliPlacementPiece) -> Array[Dictionary]:
	var found: Array[Dictionary] = []
	var is_after := false
	for other: GodotCliPlacementPiece in _grid.near(piece.bounds):
		if other == piece:
			is_after = true
			continue
		if not is_after or other.unit == piece.unit:
			continue
		if not other.does(GodotCliPlacementMount.CLIPS):
			continue
		var overlap := piece.bounds.intersection(other.bounds)
		if overlap.get_shortest_axis_size() <= _least:
			continue
		var deepest := _deepest(piece, other, overlap)
		var reverse := _deepest(other, piece, overlap)
		if reverse.depth > deepest.depth:
			deepest = reverse
		if deepest.depth > _least:
			(
				found
				. append(
					{
						"kind": "clipping",
						"path": piece.path,
						"mount": piece.mount,
						"at": deepest.at,
						"depth": deepest.depth,
						"other": other.path,
					}
				)
			)
	return found


## The point of piece deepest inside other: where it is, as `at`, and its `depth`.
func _deepest(
	piece: GodotCliPlacementPiece, other: GodotCliPlacementPiece, overlap: AABB
) -> Dictionary:
	var deepest := {"at": Vector3.ZERO, "depth": 0.0}
	for point: Vector3 in piece.to_world * piece.shape.samples:
		if not overlap.has_point(point):
			continue
		var depth := other.depth_at(point, REACH)
		if depth > deepest.depth:
			deepest = {"at": point, "depth": depth}
	return deepest
