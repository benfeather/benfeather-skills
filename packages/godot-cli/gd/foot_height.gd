extends RefCounted
## Measures raw bone animation on the base vertices of a supplied skinned body, off-tree.

const GodotDevCommon := preload("res://godot_dev_tools/rig_common.gd")
const INTERVALS := 30

var _body: Node
var _skeleton: Skeleton3D
var _surfaces: Array[GodotDevFootSurface] = []
var _error: String


func _init(path: String, filter: String) -> void:
	var target := GodotDevCommon.load_target(path)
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
	var tracks := _bone_tracks(animation)
	if tracks.is_empty():
		return {"unavailable": "no unambiguous set of bone transform tracks matches the body"}
	_skeleton.reset_bone_poses()
	var ranges: Dictionary[int, GodotDevFootRange] = {}
	for index: int in INTERVALS + 1:
		var time := animation.length * index / INTERVALS
		_pose(animation, tracks, time)
		var poses := _global_poses()
		var lowest: Dictionary[int, float] = {}
		for surface: GodotDevFootSurface in _surfaces:
			surface.sample(poses, lowest)
		for foot: int in lowest:
			if not ranges.has(foot):
				ranges[foot] = GodotDevFootRange.new()
			ranges[foot].include(lowest[foot], time)
	var feet: Array[Dictionary] = []
	var foot_bones := ranges.keys()
	foot_bones.sort()
	for foot: int in foot_bones:
		feet.append(ranges[foot].report(_skeleton.get_bone_name(foot)))
	return {"feet": feet, "samples": INTERVALS + 1}


## Off-tree pose setters leave Skeleton3D's global pose cache stale.
func _global_poses() -> Array[Transform3D]:
	var poses: Array[Transform3D] = []
	poses.resize(_skeleton.get_bone_count())
	var pending := _skeleton.get_parentless_bones()
	while not pending.is_empty():
		var bone: int = pending[pending.size() - 1]
		pending.resize(pending.size() - 1)
		var parent := _skeleton.get_bone_parent(bone)
		var local := _skeleton.get_bone_pose(bone)
		poses[bone] = local if parent < 0 else poses[parent] * local
		pending.append_array(_skeleton.get_bone_children(bone))
	return poses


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
		var surface := GodotDevFootSurface.new()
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
	if not GodotDevCommon.matches_bone(_skeleton.get_bone_name(bone), filter):
		return -1
	var foot := bone
	var parent := _skeleton.get_bone_parent(bone)
	while parent >= 0:
		if GodotDevCommon.matches_bone(_skeleton.get_bone_name(parent), filter):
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


func _bone_tracks(animation: Animation) -> Dictionary[int, int]:
	var tracks: Dictionary[int, int] = {}
	var seen: Dictionary[Vector2i, bool] = {}
	var source_path := ""
	for track: int in animation.get_track_count():
		if not animation.track_is_enabled(track) or animation.track_get_key_count(track) == 0:
			continue
		var type := animation.track_get_type(track)
		if (
			type
			not in [Animation.TYPE_POSITION_3D, Animation.TYPE_ROTATION_3D, Animation.TYPE_SCALE_3D]
		):
			continue
		var path := animation.track_get_path(track)
		var bone := _skeleton.find_bone(path.get_concatenated_subnames())
		var channel := Vector2i(bone, type)
		if bone < 0 or seen.has(channel):
			return {}
		var node_path := String(path.get_concatenated_names())
		if not tracks.is_empty() and node_path != source_path:
			return {}
		source_path = node_path
		seen[channel] = true
		tracks[track] = bone
	return tracks


func _pose(animation: Animation, tracks: Dictionary[int, int], time: float) -> void:
	for track: int in tracks:
		var bone := tracks[track]
		match animation.track_get_type(track):
			Animation.TYPE_POSITION_3D:
				_skeleton.set_bone_pose_position(
					bone, animation.position_track_interpolate(track, time)
				)
			Animation.TYPE_ROTATION_3D:
				_skeleton.set_bone_pose_rotation(
					bone, animation.rotation_track_interpolate(track, time)
				)
			Animation.TYPE_SCALE_3D:
				_skeleton.set_bone_pose_scale(bone, animation.scale_track_interpolate(track, time))


class GodotDevFootRange:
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


class GodotDevFootSurface:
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
