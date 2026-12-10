extends RefCounted
## Measures raw bone animation on the base vertices of a supplied skinned body, off-tree.

const GodotCliCommon := preload("res://godot_cli_tools/rig_common.gd")
const GodotCliClipPose := preload("res://godot_cli_tools/clip_pose.gd")
const INTERVALS := 30

var _body: Node
var _skeleton: Skeleton3D
var _poser: GodotCliClipPose
var _surfaces: Array[GodotCliFootSurface] = []
var _error: String


func _init(path: String, filter: String) -> void:
	var target := GodotCliCommon.load_target(path)
	if not target is Node:
		_error = "body must be a scene"
		return
	_body = target
	var skeletons := _body.find_children("*", "Skeleton3D", true, false)
	if _body is Skeleton3D:
		skeletons.push_front(_body)
	if skeletons.size() != 1:
		_error = "body must have exactly one Skeleton3D"
		return
	_skeleton = skeletons[0]
	_poser = GodotCliClipPose.new(_skeleton)
	for node: Node in _body.find_children("*", "MeshInstance3D", true, false):
		var mesh := node as MeshInstance3D
		if mesh.mesh == null or mesh.get_node_or_null(mesh.skeleton) != _skeleton:
			continue
		if not _add_mesh(mesh, filter):
			_error = "unsupported skin arrays or binds on %s" % _body.get_path_to(mesh)
			return
	if _surfaces.is_empty():
		_error = "no skinned mesh vertices match foot bones %s" % filter


func _notification(what: int) -> void:
	if what == NOTIFICATION_PREDELETE and is_instance_valid(_body):
		_body.free()


## Measures the sampled range of the lowest foot vertex in scene Y, in Godot units.
func measure(animation: Animation) -> Dictionary:
	if not _error.is_empty():
		return {"unavailable": _error}
	var tracks := _poser.tracks_of(animation)
	if tracks.is_empty():
		return {"unavailable": "no unambiguous set of bone transform tracks matches the body"}
	var ranges: Dictionary[int, GodotCliFootRange] = {}
	for index: int in INTERVALS + 1:
		var time := animation.length * index / INTERVALS
		var poses := _poser.poses_at(animation, tracks, time)
		var lowest: Dictionary[int, float] = {}
		for surface: GodotCliFootSurface in _surfaces:
			surface.sample(poses, lowest)
		for foot: int in lowest:
			if not ranges.has(foot):
				ranges[foot] = GodotCliFootRange.new()
			ranges[foot].include(lowest[foot], time)
	var feet: Array[Dictionary] = []
	var foot_bones := ranges.keys()
	foot_bones.sort()
	for foot: int in foot_bones:
		feet.append(ranges[foot].report(_skeleton.get_bone_name(foot)))
	return {"feet": feet, "samples": INTERVALS + 1}


func _add_mesh(mesh: MeshInstance3D, filter: String) -> bool:
	var skin := mesh.skin
	if skin == null:
		skin = _skeleton.create_skin_from_rest_transforms()
	var binds: Array[int] = []
	var feet: Array[int] = []
	for index: int in skin.get_bind_count():
		var name := skin.get_bind_name(index)
		var bone := skin.get_bind_bone(index) if name.is_empty() else _skeleton.find_bone(name)
		if bone < 0 or bone >= _skeleton.get_bone_count():
			return false
		binds.append(bone)
		feet.append(_foot_group(bone, filter))
	for index: int in mesh.mesh.get_surface_count():
		var arrays := mesh.mesh.surface_get_arrays(index)
		if arrays.is_empty() or arrays[Mesh.ARRAY_BONES] == null:
			continue
		var surface := GodotCliFootSurface.new()
		surface.skin = skin
		surface.binds = binds
		surface.scene_transform = _scene_transform(mesh)
		if not surface.set_vertices(arrays, feet):
			return false
		if not surface.selected.is_empty():
			_surfaces.append(surface)
	return true


## A matching bone owns its vertices together with any matching descendants.
func _foot_group(bone: int, filter: String) -> int:
	if not GodotCliCommon.matches_bone(_skeleton.get_bone_name(bone), filter):
		return -1
	var foot := bone
	var parent := _skeleton.get_bone_parent(bone)
	while parent >= 0:
		if GodotCliCommon.matches_bone(_skeleton.get_bone_name(parent), filter):
			foot = parent
		parent = _skeleton.get_bone_parent(parent)
	return foot


## Off-tree equivalent of a Node3D world transform, including the supplied scene root.
func _scene_transform(node: Node3D) -> Transform3D:
	var result := node.transform
	var current := node
	while not current.top_level and current.get_parent() is Node3D:
		current = current.get_parent()
		result = current.transform * result
	return result


class GodotCliFootRange:
	var _minimum := INF
	var _maximum := -INF
	var _minimum_at := 0.0

	## Accumulates the per-sample lowest vertex of one foot.
	func include(height: float, time: float) -> void:
		if height < _minimum:
			_minimum = height
			_minimum_at = time
		_maximum = maxf(_maximum, height)

	## Reports the sampled range in Godot units and the minimum's time in seconds.
	func report(bone: String) -> Dictionary:
		return {
			"bone": bone,
			"minY": snappedf(_minimum, 0.0001),
			"maxY": snappedf(_maximum, 0.0001),
			"minAt": snappedf(_minimum_at, 0.0001),
		}


class GodotCliFootSurface:
	var skin: Skin
	var binds: Array[int]
	var scene_transform: Transform3D
	var selected: Dictionary[int, int] = {}
	var _vertices: PackedVector3Array
	var _indices: PackedInt32Array
	var _weights: PackedFloat32Array
	var _stride: int

	## Selects vertices by the bone with the greatest individual weight.
	func set_vertices(arrays: Array, feet: Array[int]) -> bool:
		if not (
			arrays[Mesh.ARRAY_VERTEX] is PackedVector3Array
			and arrays[Mesh.ARRAY_BONES] is PackedInt32Array
			and arrays[Mesh.ARRAY_WEIGHTS] is PackedFloat32Array
		):
			return false
		_vertices = arrays[Mesh.ARRAY_VERTEX]
		_indices = arrays[Mesh.ARRAY_BONES]
		_weights = arrays[Mesh.ARRAY_WEIGHTS]
		if _vertices.is_empty() or _indices.size() != _weights.size():
			return false
		if _indices.size() == _vertices.size() * 4:
			_stride = 4
		elif _indices.size() == _vertices.size() * 8:
			_stride = 8
		else:
			return false
		for vertex: int in _vertices.size():
			var start := vertex * _stride
			var dominant := start
			for index: int in range(start, start + _stride):
				if _weights[index] > 0 and (_indices[index] < 0 or _indices[index] >= feet.size()):
					return false
				if _weights[index] > _weights[dominant]:
					dominant = index
			if _weights[dominant] > 0 and feet[_indices[dominant]] >= 0:
				selected[vertex] = feet[_indices[dominant]]
		return true

	## Linear blend skinning with all influences on each selected vertex.
	func sample(poses: Array[Transform3D], lowest: Dictionary[int, float]) -> void:
		var matrices: Array[Transform3D] = []
		for index: int in binds.size():
			matrices.append(poses[binds[index]] * skin.get_bind_pose(index))
		for vertex: int in selected:
			var point := Vector3.ZERO
			var start := vertex * _stride
			for index: int in range(start, start + _stride):
				if _weights[index] > 0:
					point += (matrices[_indices[index]] * _vertices[vertex]) * _weights[index]
			var foot := selected[vertex]
			lowest[foot] = minf(lowest.get(foot, INF), (scene_transform * point).y)
