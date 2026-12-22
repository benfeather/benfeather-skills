extends RefCounted
## A mesh as the placement audit casts rays at it: its triangles, their corners and points spread
## over their faces. TriangleMesh finds the hits, so none depends on the physics engine, whose
## back faces Godot's own and Jolt report differently.
##
## All of it is in the shape's own space, the mesh scaled to SIZE along its longest side, because
## TriangleMesh rounds corners to 0.0001 whatever the mesh's units are.

const SIZE := 100.0
## The widest gap between a coarse triangle's sample points.
const SAMPLE_STEP := SIZE / 8.0
## Points sampled at most, so a dense mesh costs no more than this.
const MAX_SAMPLES := 1500

## From the shape's space to the mesh's.
var to_mesh := Transform3D.IDENTITY
## The shape's bounds.
var bounds := AABB()
## Each corner once.
var corners := PackedVector3Array()
## Points on the surface: the corners, and more across each triangle wider than SAMPLE_STEP.
var samples := PackedVector3Array()

var _tree := TriangleMesh.new()
var _faces := PackedVector3Array()


## Shapes a mesh's faces, three corners each; it has no corners when they span nothing.
func _init(faces: PackedVector3Array) -> void:
	var box := AABB(faces[0] if not faces.is_empty() else Vector3.ZERO, Vector3.ZERO)
	for corner: Vector3 in faces:
		box = box.expand(corner)
	var longest := box.get_longest_axis_size()
	if longest > 0.0:
		_build(faces, SIZE / longest)


## The first face from one point to another, both in the shape's space: its `position`, and whether
## it `is_back`, met from behind. Empty when none is met.
func cast(from: Vector3, to: Vector3) -> Dictionary:
	var hit := _tree.intersect_segment(from, to)
	if hit.is_empty():
		return {}
	var first := int(hit.face_index) * 3
	# The hit's own normal is turned to face the ray, so the side comes from the face's corners.
	var front := Plane(_faces[first], _faces[first + 1], _faces[first + 2]).normal
	return {"position": hit.position, "is_back": front.dot(to - from) > 0.0}


func _build(faces: PackedVector3Array, zoom: float) -> void:
	to_mesh = Transform3D.IDENTITY.scaled(Vector3.ONE / zoom)
	_tree.create_from_faces(Transform3D.IDENTITY.scaled(Vector3.ONE * zoom) * faces)
	_faces = _tree.get_faces()
	var seen: Dictionary[Vector3, bool] = {}
	bounds = AABB(_faces[0], Vector3.ZERO)
	for corner: Vector3 in _faces:
		if not seen.has(corner):
			seen[corner] = true
			bounds = bounds.expand(corner)
	corners = PackedVector3Array(seen.keys())
	for first: int in range(0, _faces.size(), 3):
		_spread(_faces[first], _faces[first + 1], _faces[first + 2], seen)
	var every := ceili(seen.size() / float(MAX_SAMPLES))
	var points := PackedVector3Array(seen.keys())
	for index: int in range(0, points.size(), every):
		samples.append(points[index])


## Adds an even grid of points across a triangle, no wider apart than SAMPLE_STEP.
func _spread(a: Vector3, b: Vector3, c: Vector3, into: Dictionary[Vector3, bool]) -> void:
	var longest := maxf(a.distance_to(b), maxf(b.distance_to(c), c.distance_to(a)))
	var steps := ceili(longest / SAMPLE_STEP)
	if steps < 2:
		return
	for i: int in steps + 1:
		for j: int in steps + 1 - i:
			into[a + (b - a) * (i / float(steps)) + (c - a) * (j / float(steps))] = true
