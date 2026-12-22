extends RefCounted
## The placement audit's floating check: a piece floats when nothing holds any of its feet.

const GodotCliPlacementGrid := preload("res://godot_cli_tools/placement_grid.gd")
const GodotCliPlacementMount := preload("res://godot_cli_tools/placement_mount.gd")
const GodotCliPlacementPiece := preload("res://godot_cli_tools/placement_piece.gd")
const GodotCliPlacementScene := preload("res://godot_cli_tools/placement_scene.gd")

## A foot this far into a surface still stands on it.
const SUNK := 0.02
## The nearest and farthest a surface may lie in front of a foot that is behind it; between them, it
## is the piece's own height.
const BEHIND_LEAST := 0.25
const BEHIND_MOST := 4.0
## How far the audit looks down: from a floating piece to what it floats over, and from above a foot
## to a ground body it may lie under.
const DROP := 100.0
## Moves a foot off the plane it may share with a neighbour's side.
const INWARD := 0.001
const AXES: Array[Vector3] = [
	Vector3.UP, Vector3.DOWN, Vector3.LEFT, Vector3.RIGHT, Vector3.FORWARD, Vector3.BACK
]

var _scene: GodotCliPlacementScene
var _grid: GodotCliPlacementGrid
var _space: PhysicsDirectSpaceState3D
var _gap: float
var _ground: Array[GodotCliPlacementPiece] = []
var _water: Array[GodotCliPlacementPiece] = []


## Checks the scene's pieces against each other and the space's bodies: a foot at most `gap` above
## something stands on it.
func _init(
	scene: GodotCliPlacementScene,
	grid: GodotCliPlacementGrid,
	space: PhysicsDirectSpaceState3D,
	gap: float
) -> void:
	_scene = scene
	_grid = grid
	_space = space
	_gap = gap
	for piece: GodotCliPlacementPiece in scene.pieces:
		if piece.mount == &"ground":
			_ground.append(piece)
		elif piece.mount == &"water":
			_water.append(piece)


## The finding of a piece that floats, empty for one that is held.
func check(piece: GodotCliPlacementPiece) -> Dictionary:
	var feet := _feet(piece)
	var reach := clampf(piece.bounds.size.y, BEHIND_LEAST, BEHIND_MOST)
	var near := _holders(piece, piece.bounds.grow(reach))
	for foot: Vector3 in feet:
		if _is_standing(piece, foot, near) or _is_behind(piece, foot, near, reach):
			return {}
		if _is_in_water(foot) or _is_buried(piece, foot):
			return {}
	var found := {"kind": "floating", "path": piece.path, "mount": piece.mount}
	found.merge({"at": feet[0], "gap": null, "other": null})
	for foot: Vector3 in feet:
		var column := AABB(foot + Vector3.DOWN * DROP, Vector3.UP * DROP).grow(_gap)
		var below := _below(piece, foot, _holders(piece, column), DROP)
		if not below.is_empty() and (found.gap == null or below.gap < found.gap):
			found.merge({"at": foot, "gap": below.gap, "other": below.other}, true)
	return found


## The lowest corner in each quarter of the piece's footprint, and the middle of its underside.
func _feet(piece: GodotCliPlacementPiece) -> Array[Vector3]:
	var middle := piece.bounds.get_center()
	var lowest: Dictionary[int, Vector3] = {}
	for corner: Vector3 in piece.to_world * piece.shape.corners:
		var quarter := int(corner.x > middle.x) + 2 * int(corner.z > middle.z)
		if not lowest.has(quarter) or corner.y < lowest[quarter].y:
			lowest[quarter] = corner
	var feet: Array[Vector3] = []
	for quarter: int in 4:
		if lowest.has(quarter):
			feet.append(lowest[quarter])
	var under := Vector3(middle.x, piece.bounds.position.y - 1.0, middle.z)
	var underside := piece.cast(under, Vector3(middle.x, piece.bounds.end.y + 1.0, middle.z))
	if not underside.is_empty():
		feet.append(underside.position)
	return feet


func _holders(piece: GodotCliPlacementPiece, box: AABB) -> Array[GodotCliPlacementPiece]:
	return _grid.near(box).filter(
		func(other: GodotCliPlacementPiece) -> bool:
			return other != piece and other.does(GodotCliPlacementMount.HOLDS)
	)


func _is_standing(
	piece: GodotCliPlacementPiece, foot: Vector3, near: Array[GodotCliPlacementPiece]
) -> bool:
	return not _below(piece, foot, near, _gap).is_empty()


## The first front face or body at most `drop` below a foot: its `gap` and what it is part of, as
## `other`. Empty when there is none.
func _below(
	piece: GodotCliPlacementPiece,
	foot: Vector3,
	holders: Array[GodotCliPlacementPiece],
	drop: float
) -> Dictionary:
	var from := foot + Vector3.UP * SUNK
	var to := foot + Vector3.DOWN * drop
	var found := {}
	for other: GodotCliPlacementPiece in holders:
		var hit := other.cast(from, to)
		if hit.is_empty() or hit.is_back:
			continue
		if found.is_empty() or hit.distance - SUNK < found.gap:
			found = {"gap": hit.distance - SUNK, "other": other.path}
	var body := _space.intersect_ray(_ray(piece, from, to))
	if not body.is_empty():
		var gap := from.distance_to(body.position) - SUNK
		if found.is_empty() or gap < found.gap:
			found = {"gap": gap, "other": _scene.path_of(body.collider as Node)}
	return found


## Whether a surface lies behind the foot along an axis: the foot is inside something, or below a
## floor or past a wall it sank through.
func _is_behind(
	piece: GodotCliPlacementPiece, foot: Vector3, near: Array[GodotCliPlacementPiece], reach: float
) -> bool:
	var from := _inward(piece, foot)
	for other: GodotCliPlacementPiece in near:
		for axis: Vector3 in AXES:
			if other.cast(from, from + axis * reach).get("is_back", false):
				return true
	return false


func _is_in_water(foot: Vector3) -> bool:
	for water: GodotCliPlacementPiece in _water:
		if not _cast_up(water, foot).is_empty():
			return true
	return false


## Whether the ground is over the foot: a ground mesh met from behind, or a ground body, whose
## height map no ray meets from below, met from above.
func _is_buried(piece: GodotCliPlacementPiece, foot: Vector3) -> bool:
	for ground: GodotCliPlacementPiece in _ground:
		if ground != piece and _cast_up(ground, _inward(piece, foot)).get("is_back", false):
			return true
	if _scene.ground_bodies.is_empty():
		return false
	var ray := _ray(piece, foot + Vector3.UP * DROP, foot)
	var hit := _space.intersect_ray(ray)
	while not hit.is_empty() and not hit.rid in _scene.ground_bodies:
		ray.exclude = ray.exclude + [hit.rid]
		hit = _space.intersect_ray(ray)
	return not hit.is_empty()


func _cast_up(piece: GodotCliPlacementPiece, foot: Vector3) -> Dictionary:
	var top := piece.bounds.end.y + 1.0
	return {} if foot.y > top else piece.cast(foot, Vector3(foot.x, top, foot.z))


func _inward(piece: GodotCliPlacementPiece, foot: Vector3) -> Vector3:
	return foot + (piece.bounds.get_center() - foot).sign() * INWARD


## A ray at every body but the piece's own and those that hold nothing up.
func _ray(piece: GodotCliPlacementPiece, from: Vector3, to: Vector3) -> PhysicsRayQueryParameters3D:
	var ray := PhysicsRayQueryParameters3D.create(from, to)
	ray.exclude = piece.bodies + _scene.ignored_bodies
	ray.hit_back_faces = false
	return ray
