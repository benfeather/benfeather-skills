extends RefCounted
## Splits the placement audit's code-built meshes into islands, the parts of a mesh that share no
## corner, and joins touching islands into units.

const GodotCliPlacementGrid := preload("res://godot_cli_tools/placement_grid.gd")
const GodotCliPlacementPiece := preload("res://godot_cli_tools/placement_piece.gd")


## The faces of each island of a mesh's faces, in the order the mesh first draws them.
static func split(faces: PackedVector3Array) -> Array[PackedVector3Array]:
	var ids: Dictionary[Vector3, int] = {}
	var links := PackedInt32Array()
	for first: int in range(0, faces.size(), 3):
		var root := -1
		for corner: Vector3 in faces.slice(first, first + 3):
			var key := corner.snappedf(0.0001)
			if not ids.has(key):
				ids[key] = links.size()
				links.append(links.size())
			var other := _root(links, ids[key])
			root = other if root < 0 else root
			links[other] = root
	var islands: Dictionary[int, PackedVector3Array] = {}
	for first: int in range(0, faces.size(), 3):
		var root := _root(links, ids[faces[first].snappedf(0.0001)])
		var island: PackedVector3Array = islands.get(root, PackedVector3Array())
		island.append_array(faces.slice(first, first + 3))
		islands[root] = island
	return islands.values()


## Numbers every piece's unit: islands under one parent that touch within `reach` share one, and
## each piece given a unit already keeps it.
static func unite(
	pieces: Array[GodotCliPlacementPiece], grid: GodotCliPlacementGrid, reach: float
) -> void:
	var links := PackedInt32Array(range(pieces.size()))
	var indexes: Dictionary[GodotCliPlacementPiece, int] = {}
	for index: int in pieces.size():
		indexes[pieces[index]] = index
	for piece: GodotCliPlacementPiece in pieces:
		if piece.island_parent == 0:
			continue
		for other: GodotCliPlacementPiece in grid.near(piece.bounds.grow(reach)):
			if indexes[other] <= indexes[piece] or other.island_parent != piece.island_parent:
				continue
			var root := _root(links, indexes[piece])
			var other_root := _root(links, indexes[other])
			if root == other_root:
				continue
			if _touches(piece, other, reach) or _touches(other, piece, reach):
				links[other_root] = root
	for index: int in pieces.size():
		if pieces[index].unit == 0:
			pieces[index].unit = -1 - _root(links, index)


static func _touches(
	piece: GodotCliPlacementPiece, other: GodotCliPlacementPiece, reach: float
) -> bool:
	var zone := other.bounds.grow(reach)
	for point: Vector3 in piece.to_world * piece.shape.samples:
		if not zone.has_point(point):
			continue
		for way: Vector3 in [Vector3.RIGHT, Vector3.UP, Vector3.BACK]:
			if not other.cast(point - way * reach, point + way * reach).is_empty():
				return true
	return false


## The root of a union, halving the path to it on the way.
static func _root(links: PackedInt32Array, index: int) -> int:
	while links[index] != index:
		links[index] = links[links[index]]
		index = links[index]
	return index
