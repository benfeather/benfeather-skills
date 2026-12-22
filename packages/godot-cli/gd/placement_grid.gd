extends RefCounted
## Finds the placement audit's pieces near a box. Each piece is filed in the cells of a grid whose
## cells are at least as long as it is, so a pebble and a terrain each lie in at most eight.

const GodotCliPlacementPiece := preload("res://godot_cli_tools/placement_piece.gd")

const SMALLEST_CELL := 1.0
const CELL_GROWTH := 4.0

## By cell length, by cell, the indexes of the pieces in it.
var _levels: Dictionary[float, Dictionary] = {}
var _pieces: Array[GodotCliPlacementPiece]


func _init(pieces: Array[GodotCliPlacementPiece]) -> void:
	_pieces = pieces
	for index: int in pieces.size():
		var length := SMALLEST_CELL
		while length < pieces[index].bounds.get_longest_axis_size():
			length *= CELL_GROWTH
		var level: Dictionary = _levels.get_or_add(length, {})
		for cell: Vector3i in _cells(pieces[index].bounds, length):
			var filed: Array = level.get_or_add(cell, [])
			filed.append(index)


## The pieces whose bounds meet the box, in the scene's order.
func near(box: AABB) -> Array[GodotCliPlacementPiece]:
	var found: Dictionary[int, bool] = {}
	for length: float in _levels:
		var level := _levels[length]
		for cell: Vector3i in _cells(box, length):
			for index: int in level.get(cell, []):
				if box.intersects(_pieces[index].bounds):
					found[index] = true
	var indexes := found.keys()
	indexes.sort()
	var pieces: Array[GodotCliPlacementPiece] = []
	for index: int in indexes:
		pieces.append(_pieces[index])
	return pieces


static func _cells(box: AABB, length: float) -> Array[Vector3i]:
	var first := Vector3i((box.position / length).floor())
	var last := Vector3i((box.end / length).floor())
	var cells: Array[Vector3i] = []
	for x: int in range(first.x, last.x + 1):
		for y: int in range(first.y, last.y + 1):
			for z: int in range(first.z, last.z + 1):
				cells.append(Vector3i(x, y, z))
	return cells
