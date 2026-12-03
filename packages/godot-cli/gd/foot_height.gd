extends RefCounted
## Measures raw bone animation on the base vertices of a supplied skinned body, off-tree.

const GodotDevRigCommon := preload("res://godot_dev_tools/rig_common.gd")
const INTERVALS := 30

var _body: Node
var _skeleton: Skeleton3D
var _surfaces: Array[GodotDevFootSurface] = []
var _error: String


func _init(path: String, filter: String) -> void:
	var target := GodotDevRigCommon.load_target(path)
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
	var overall := GodotDevHeightRange.new()
	var by_bone: Dictionary[int, GodotDevHeightRange] = {}
	for index: int in INTERVALS + 1:
		var time := animation.length * index / INTERVALS
		_pose(animation, tracks, time)
		var poses := _global_poses()
		var lowest := INF
		var sample: Dictionary[int, float] = {}
		for surface: GodotDevFootSurface in _surfaces:
			lowest = minf(lowest, surface.lowest_y(poses, sample))
		overall.include(lowest, time)
		for bone: int in sample:
			if not by_bone.has(bone):
				by_bone[bone] = GodotDevHeightRange.new()
			by_bone[bone].include(sample[bone], time)
	var bones: Dictionary = {}
	for bone: int in by_bone:
		bones[_skeleton.get_bone_name(bone)] = by_bone[bone].report()
	var result := overall.report()
	result.samples = INTERVALS + 1
	result.bones = bones
	return result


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
	var feet: Array[bool] = []
	for index: int in skin.get_bind_count():
		var name := skin.get_bind_name(index)
		var bone := skin.get_bind_bone(index) if name.is_empty() else _skeleton.find_bone(name)
		if bone < 0 or bone >= _skeleton.get_bone_count():
			return false
		binds.append(bone)
		feet.append(GodotDevRigCommon.matches_bone(_skeleton.get_bone_name(bone), filter))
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


class GodotDevHeightRange:
	var minimum := INF
	var maximum := -INF
	var minimum_at := 0.0

	func include(height: float, time: float) -> void:
		if height < minimum:
			minimum = height
			minimum_at = time
		maximum = maxf(maximum, height)

	func report() -> Dictionary:
		return {
			"minY": snappedf(minimum, 0.0001),
			"maxY": snappedf(maximum, 0.0001),
			"minAt": snappedf(minimum_at, 0.0001),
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
	func set_vertices(arrays: Array, feet: Array[bool]) -> bool:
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
			if _weights[dominant] > 0 and feet[_indices[dominant]]:
				selected[vertex] = binds[_indices[dominant]]
		return true

	## Linear blend skinning with all influences on each selected vertex.
	func lowest_y(poses: Array[Transform3D], sample: Dictionary[int, float]) -> float:
		var matrices: Array[Transform3D] = []
		for index: int in binds.size():
			matrices.append(poses[binds[index]] * skin.get_bind_pose(index))
		var lowest := INF
		for vertex: int in selected:
			var point := Vector3.ZERO
			var start := vertex * _stride
			for index: int in range(start, start + _stride):
				if _weights[index] > 0:
					point += (matrices[_indices[index]] * _vertices[vertex]) * _weights[index]
			var height := (scene_transform * point).y
			var bone := selected[vertex]
			sample[bone] = minf(float(sample.get(bone, INF)), height)
			lowest = minf(lowest, height)
		return lowest
