extends SceneTree
## godot-cli's runner for `scene clips`: loads the scene, AnimationLibrary or Animation named in the
## job file at $GODOT_CLI_JOB and writes each clip's length, loop mode, tracks by type and its root
## bone's travel; with `detail`, every track (path, type, key count, first and last key); with
## `samples` or `times`, the `bone` bones' poses through each clip (bone_sampler.gd); with
## `other`, a comparison of its clips with the other's (clip_diff.gd). Scenes are instanced but
## not added to the tree, so no node's _ready runs.

const GodotCliCommon := preload("res://godot_cli_tools/rig_common.gd")
const GodotCliFootHeight := preload("res://godot_cli_tools/foot_height.gd")
const GodotCliClipDiff := preload("res://godot_cli_tools/clip_diff.gd")
const GodotCliBoneSampler := preload("res://godot_cli_tools/bone_sampler.gd")

## Bones taken as a clip's root, in order, when the job names none (matched without case).
const ROOT_BONES: Array[String] = ["root", "hips", "pelvis", "mixamorig:hips", "mixamorig_hips"]
const TRAVEL_SAMPLES := 30


func _initialize() -> void:
	_run.call_deferred()


func _run() -> void:
	var job := GodotCliCommon.read_job()
	var result := {"ok": false, "error": ""}
	var file := String(job.get("scene", ""))
	var target := GodotCliCommon.load_target(file)
	var clips := GodotCliCommon.clips_of(target, file)
	if target == null:
		result.error = "can't load %s" % file
	elif clips.is_empty():
		result.error = "%s holds no animation clips" % file
	else:
		result.merge(
			{"ok": true, "clips": _report(clips, job, target), "names": clips.keys()}, true
		)
		if not String(job.get("other", "")).is_empty():
			_compare(result, clips, job)
	if not String(result.error).is_empty():
		result.ok = false
		printerr("ERROR: godot-cli: " + String(result.error))
	GodotCliCommon.release(target)
	GodotCliCommon.write_result(job, result)
	quit(0 if result.ok else 1)


func _compare(result: Dictionary, clips: Dictionary, job: Dictionary) -> void:
	var file := String(job.other)
	var other := GodotCliCommon.load_target(file)
	var theirs := GodotCliCommon.clips_of(other, file)
	if theirs.is_empty():
		result.error = "%s holds no animation clips to compare" % file
	else:
		result.diff = GodotCliClipDiff.compare(_chosen(clips, job), theirs, job)
	GodotCliCommon.release(other)


## The clips the job's clip filter keeps.
func _chosen(clips: Dictionary, job: Dictionary) -> Dictionary:
	var kept := {}
	for key: String in clips:
		if GodotCliCommon.matches(key, String(job.get("clip", ""))):
			kept[key] = clips[key]
	return kept


func _report(clips: Dictionary, job: Dictionary, target: Object) -> Array:
	var found: Array = []
	var skeleton_roots := GodotCliCommon.root_bones(target)
	var body := String(job.get("body", ""))
	var feet: GodotCliFootHeight
	if not body.is_empty():
		feet = GodotCliFootHeight.new(body, String(job.get("footBone", "*foot*,*toe*")))
	var sampler: GodotCliBoneSampler
	if int(job.get("samples", 0)) > 0 or not (job.get("times", []) as Array).is_empty():
		sampler = GodotCliBoneSampler.new(target, job)
	var chosen := _chosen(clips, job)
	for key: String in chosen:
		var animation: Animation = chosen[key]
		var types := {}
		var tracks: Array = []
		for track: int in animation.get_track_count():
			var type := GodotCliCommon.TRACK_TYPES[animation.track_get_type(track)]
			types[type] = int(types.get(type, 0)) + 1
			if (
				bool(job.get("detail", false))
				and _bone_matches(animation, track, String(job.get("bone", "")))
			):
				tracks.append(_track(animation, track))
		var clip := {
			"name": key,
			"length": snappedf(animation.length, 0.001),
			"loop": GodotCliCommon.LOOP_MODES[animation.loop_mode],
			"step": snappedf(animation.step, 0.0001),
			"tracks": animation.get_track_count(),
			"types": types,
			"root":
			_travel(
				animation, _root_bone(animation, String(job.get("rootBone", "")), skeleton_roots)
			),
		}
		if bool(job.get("detail", false)):
			clip.trackList = tracks
		if feet != null:
			clip.footHeight = feet.measure(animation)
		if sampler != null:
			clip.bonePoses = sampler.sample(animation)
		found.append(clip)
	return found


## Whether the track animates a bone (or node) the filter names; a filter matches the subname.
func _bone_matches(animation: Animation, track: int, filter: String) -> bool:
	var path := animation.track_get_path(track)
	var subject: String = (
		String(path.get_concatenated_subnames()) if path.get_subname_count() > 0 else String(path)
	)
	return GodotCliCommon.matches_bone(subject, filter)


func _track(animation: Animation, track: int) -> Dictionary:
	var keys := animation.track_get_key_count(track)
	var first: float = animation.track_get_key_time(track, 0) if keys > 0 else 0.0
	var last: float = animation.track_get_key_time(track, keys - 1) if keys > 0 else 0.0
	var report := {
		"path": String(animation.track_get_path(track)),
		"type": GodotCliCommon.TRACK_TYPES[animation.track_get_type(track)],
		"keys": keys,
		"interpolation": animation.track_get_interpolation_type(track),
		"compressed": animation.track_is_compressed(track),
		"times": [snappedf(first, 0.001), snappedf(last, 0.001)],
		"first": _value(animation, track, first) if keys > 0 else "",
		"last": _value(animation, track, last) if keys > 0 else "",
	}

	if animation.track_get_type(track) == Animation.TYPE_ROTATION_3D and keys > 0:
		report.swingDegrees = _rotation_swing(animation, track, keys)
	return report


## Maximum shortest-arc angle from the first stored rotation, over all stored keys.
func _rotation_swing(animation: Animation, track: int, keys: int) -> float:
	var first: Quaternion = animation.track_get_key_value(track, 0)
	var inverse := first.normalized().inverse()
	var maximum := 0.0
	for key: int in range(1, keys):
		var rotation: Quaternion = animation.track_get_key_value(track, key)
		var relative := inverse * rotation.normalized()
		var angle := (
			2.0 * atan2(Vector3(relative.x, relative.y, relative.z).length(), absf(relative.w))
		)
		maximum = maxf(maximum, angle)
	return snappedf(rad_to_deg(maximum), 0.01)


## A track's value at a time: interpolated for the transform tracks, so compressed tracks read too.
func _value(animation: Animation, track: int, time: float) -> String:
	var value: Variant
	match animation.track_get_type(track):
		Animation.TYPE_POSITION_3D:
			value = animation.position_track_interpolate(track, time)
		Animation.TYPE_ROTATION_3D:
			value = animation.rotation_track_interpolate(track, time)
		Animation.TYPE_SCALE_3D:
			value = animation.scale_track_interpolate(track, time)
		Animation.TYPE_BLEND_SHAPE:
			value = animation.blend_shape_track_interpolate(track, time)
		Animation.TYPE_VALUE:
			value = animation.value_track_interpolate(track, time)
		Animation.TYPE_METHOD:
			return String(
				animation.method_track_get_name(track, animation.track_find_key(track, time))
			)
		_:
			return ""
	return GodotCliCommon.show(value)


## The track of a type on the named bone, else -1.
func _bone_track(animation: Animation, bone: String, type: int) -> int:
	for track: int in animation.get_track_count():
		var path := animation.track_get_path(track)
		if (
			animation.track_get_type(track) == type
			and path.get_subname_count() > 0
			and path.get_concatenated_subnames().nocasecmp_to(bone) == 0
		):
			return track
	return -1


## The root bone: the one named, else the first of ROOT_BONES, then of the skeletons' parentless
## bones, with a position track; empty when none has one.
func _root_bone(animation: Animation, named: String, skeleton_roots: Array[String]) -> String:
	var candidates: Array[String] = [named]
	if named.is_empty():
		candidates.assign(ROOT_BONES + skeleton_roots)
	for bone: String in candidates:
		var track := _bone_track(animation, bone, Animation.TYPE_POSITION_3D)
		if track >= 0:
			return animation.track_get_path(track).get_concatenated_subnames()
	return ""


## How far the root bone moves over the clip: start to end, the most it strays from its start,
## and how far it turns about Y; null when the clip has no root position track.
func _travel(animation: Animation, bone: String) -> Variant:
	if bone.is_empty():
		return null
	var track := _bone_track(animation, bone, Animation.TYPE_POSITION_3D)
	var start := animation.position_track_interpolate(track, 0.0)
	var end := animation.position_track_interpolate(track, animation.length)
	var most := 0.0
	for sample: int in TRAVEL_SAMPLES + 1:
		var at := animation.length * sample / TRAVEL_SAMPLES
		most = maxf(most, animation.position_track_interpolate(track, at).distance_to(start))
	var turn := 0.0
	var rotation := _bone_track(animation, bone, Animation.TYPE_ROTATION_3D)
	if rotation >= 0:
		var before := Basis(animation.rotation_track_interpolate(rotation, 0.0)) * Vector3.BACK
		var after := (
			Basis(animation.rotation_track_interpolate(rotation, animation.length)) * Vector3.BACK
		)
		turn = rad_to_deg(angle_difference(atan2(before.x, before.z), atan2(after.x, after.z)))
	var moved := end - start
	return {
		"bone": bone,
		"start": GodotCliCommon.vector(start),
		"end": GodotCliCommon.vector(end),
		"travel": GodotCliCommon.vector(moved),
		"ground": snappedf(Vector2(moved.x, moved.z).length(), 0.0001),
		"farthest": snappedf(most, 0.0001),
		"turn": snappedf(turn, 0.01),
	}
