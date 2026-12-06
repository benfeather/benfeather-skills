extends RefCounted
## Samples bones' poses through a clip, off-tree, in another bone's frame or the skeleton's, and
## their mean over the samples: the rotation mean is the chordal L2 mean (the dominant eigenvector
## of the summed quaternion outer products), which, unlike averaged Euler angles, is sign- and
## wrap-safe.

const GodotDevCommon := preload("res://godot_dev_tools/rig_common.gd")
const GodotDevClipPose := preload("res://godot_dev_tools/clip_pose.gd")
## Power iterations for the mean's eigenvector; the start near the answer needs few.
const MEAN_ITERATIONS := 32

var _owned: Node
var _skeleton: Skeleton3D
var _poser: GodotDevClipPose
var _bones: Array[int] = []
var _frame := -1
var _count: int
var _times: Array[float] = []
var _error: String


## Samples the bones the job's `bone` globs name on the scene's one skeleton, else on the job's
## `body`, at its `times` or `samples` evenly spaced times, in the frame of its `frame` bone.
func _init(target: Object, job: Dictionary) -> void:
	_skeleton = _only_skeleton(target)
	var body := String(job.get("body", ""))
	if _skeleton == null and not body.is_empty():
		var loaded := GodotDevCommon.load_target(body)
		if loaded is Node:
			_owned = loaded
		_skeleton = _only_skeleton(loaded)
	if _skeleton == null:
		_error = "sampling needs exactly one Skeleton3D in the scene, else in --body"
		return
	_poser = GodotDevClipPose.new(_skeleton)
	_count = int(job.get("samples", 0))
	_times.assign(job.get("times", []))
	var filter := String(job.get("bone", ""))
	for bone: int in _skeleton.get_bone_count():
		if GodotDevCommon.matches_bone(_skeleton.get_bone_name(bone), filter):
			_bones.append(bone)
	var frame := String(job.get("frame", ""))
	if not frame.is_empty():
		_frame = _skeleton.find_bone(frame)
		if _frame < 0:
			_error = "the skeleton has no bone %s for --frame" % frame
	if _bones.is_empty():
		_error = "no bone of the skeleton matches %s" % filter


func _notification(what: int) -> void:
	if what == NOTIFICATION_PREDELETE and is_instance_valid(_owned):
		_owned.free()


## Each bone's pose at each sampled time, in the frame, and its mean over them.
func sample(animation: Animation) -> Dictionary:
	if not _error.is_empty():
		return {"unavailable": _error}
	var tracks := _poser.tracks_of(animation)
	if tracks.is_empty():
		return {"unavailable": "no unambiguous set of bone transform tracks matches the skeleton"}
	var times := _sample_times(animation)
	var relative: Array[Array] = []
	for bone: int in _bones:
		relative.append([])
	for time: float in times:
		var poses := _poser.poses_at(animation, tracks, time)
		var into_frame := Transform3D.IDENTITY if _frame < 0 else poses[_frame].affine_inverse()
		for index: int in _bones.size():
			relative[index].append(into_frame * poses[_bones[index]])
	var bones: Array[Dictionary] = []
	for index: int in _bones.size():
		bones.append(_bone_report(_skeleton.get_bone_name(_bones[index]), relative[index]))
	var shown: Array[float] = []
	for time: float in times:
		shown.append(snappedf(time, 0.0001))
	return {
		"frame": "skeleton" if _frame < 0 else _skeleton.get_bone_name(_frame),
		"times": shown,
		"bones": bones,
	}


## The times asked for, wrapped into a looping clip or clamped into another; else the count
## spread evenly, a looping clip's end left out as it repeats its start.
func _sample_times(animation: Animation) -> Array[float]:
	var length := animation.length
	var looping := animation.loop_mode != Animation.LOOP_NONE
	var times: Array[float] = []
	for time: float in _times:
		times.append(fposmod(time, length) if looping and length > 0 else clampf(time, 0, length))
	if times.is_empty():
		var spans := _count if looping else maxi(_count - 1, 1)
		for index: int in _count:
			times.append(length * index / spans)
	return times


static func _bone_report(bone: String, poses: Array) -> Dictionary:
	var rotations: Array[Quaternion] = []
	var origin := Vector3.ZERO
	var samples: Array[Dictionary] = []
	for pose: Transform3D in poses:
		var rotation := _canonical(pose.basis.get_rotation_quaternion())
		rotations.append(rotation)
		origin += pose.origin / poses.size()
		samples.append(_pose_report(rotation, pose.origin))
	var mean := mean_rotation(rotations)
	var spread := 0.0
	for rotation: Quaternion in rotations:
		spread = maxf(spread, _angle_between(mean, rotation))
	var mean_report := _pose_report(mean, origin)
	mean_report.spreadDegrees = snappedf(rad_to_deg(spread), 0.01)
	return {"bone": bone, "samples": samples, "mean": mean_report}


## A rotation as its quaternion (x, y, z, w), Euler degrees (YXZ), the bone's +Y axis it turns
## to, and the bone's origin.
static func _pose_report(rotation: Quaternion, origin: Vector3) -> Dictionary:
	return {
		"rotation":
		[
			snappedf(rotation.x, 0.0001),
			snappedf(rotation.y, 0.0001),
			snappedf(rotation.z, 0.0001),
			snappedf(rotation.w, 0.0001),
		],
		"degrees": GodotDevCommon.degrees(rotation),
		"yAxis": GodotDevCommon.vector(Basis(rotation) * Vector3.UP),
		"origin": GodotDevCommon.vector(origin),
	}


## The chordal L2 mean of rotations: the unit quaternion q maximising the sum of (q . r)^2, found
## by power iteration on the sum of r r^T from the sign-aligned sum.
static func mean_rotation(rotations: Array[Quaternion]) -> Quaternion:
	if rotations.is_empty():
		return Quaternion.IDENTITY
	var outer := PackedFloat64Array()
	outer.resize(16)
	var start := Vector4.ZERO
	for rotation: Quaternion in rotations:
		var r := Vector4(rotation.x, rotation.y, rotation.z, rotation.w)
		start += r if r.dot(start) >= 0 else -r
		for row: int in 4:
			for column: int in 4:
				outer[row * 4 + column] += r[row] * r[column]
	var mean := start.normalized() if start.length() > 0 else Vector4(0, 0, 0, 1)
	for iteration: int in MEAN_ITERATIONS:
		var next := Vector4.ZERO
		for row: int in 4:
			for column: int in 4:
				next[row] += outer[row * 4 + column] * mean[column]
		mean = next.normalized()
	return _canonical(Quaternion(mean.x, mean.y, mean.z, mean.w))


## The quaternion's sign with w >= 0, the same rotation, so samples read alike.
static func _canonical(rotation: Quaternion) -> Quaternion:
	return -rotation if rotation.w < 0 else rotation


static func _angle_between(a: Quaternion, b: Quaternion) -> float:
	return 2.0 * acos(clampf(absf(a.dot(b)), 0.0, 1.0))


static func _only_skeleton(target: Object) -> Skeleton3D:
	if not target is Node:
		return null
	var node := target as Node
	var skeletons := node.find_children("*", "Skeleton3D", true, false)
	if node is Skeleton3D:
		skeletons.push_front(node)
	return skeletons[0] if skeletons.size() == 1 else null
