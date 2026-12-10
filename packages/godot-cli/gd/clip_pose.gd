extends RefCounted
## Poses a Skeleton3D off-tree from a clip's raw bone transform tracks and reads back each bone's
## skeleton-space pose; a bone no track drives keeps its rest. Shared by `scene clips`' samplers.

var _skeleton: Skeleton3D


func _init(skeleton: Skeleton3D) -> void:
	_skeleton = skeleton


## The clip's enabled bone transform tracks to the bones they drive, with the skeleton reset to
## rest; empty when a track names no bone, two drive one channel, or they drive several nodes.
func tracks_of(animation: Animation) -> Dictionary[int, int]:
	_skeleton.reset_bone_poses()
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


## Every bone's skeleton-space pose with the clip's tracks (from tracks_of) applied at time.
func poses_at(
	animation: Animation, tracks: Dictionary[int, int], time: float
) -> Array[Transform3D]:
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
	return _global_poses()


## Composed by hand: off-tree pose setters leave Skeleton3D's global pose cache stale.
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
