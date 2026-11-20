extends RefCounted
## How the clips of two animation sources differ, for `scene clips --diff`: clips paired by name
## (or the only clip of each), and per pair the tracks only one side has and the transform tracks
## that differ most, sampled across the shorter clip.

const GodotDevCommon := preload("res://godot_dev_tools/rig_common.gd")
const SAMPLES := 30


## The comparison of each pair of clips: ours (already filtered) against theirs.
static func compare(ours: Dictionary, theirs: Dictionary, job: Dictionary) -> Array:
	var found: Array = []
	var top := int(job.get("top", 10))
	if ours.size() == 1 and theirs.size() == 1:
		var mine: String = ours.keys()[0]
		var other: String = theirs.keys()[0]
		return [_pair(mine, other, ours[mine], theirs[other], top)]
	for key: String in ours:
		if theirs.has(key):
			found.append(_pair(key, key, ours[key], theirs[key], top))
		else:
			found.append({"clip": key, "other": "", "missing": true})
	for key: String in theirs:
		if not ours.has(key) and String(job.get("clip", "")).is_empty():
			found.append({"clip": "", "other": key, "missing": true})
	return found


static func _key(animation: Animation, track: int) -> String:
	return "%s %d" % [animation.track_get_path(track), animation.track_get_type(track)]


static func _pair(mine: String, other: String, a: Animation, b: Animation, top: int) -> Dictionary:
	var theirs := {}
	for track: int in b.get_track_count():
		theirs[_key(b, track)] = track
	var only_ours: Array = []
	var differences: Array = []
	for track: int in a.get_track_count():
		var key := _key(a, track)
		if not theirs.has(key):
			only_ours.append(_label(a, track))
			continue
		var change := _largest(a, track, b, int(theirs[key]))
		theirs.erase(key)
		if change.size() > 0:
			differences.append(change)
	differences.sort_custom(
		func(x: Dictionary, y: Dictionary) -> bool: return float(x.max) > float(y.max)
	)
	var only_theirs: Array = []
	for key: String in theirs:
		only_theirs.append(_label(b, int(theirs[key])))
	return {
		"clip": mine,
		"other": other,
		"missing": false,
		"lengths": [snappedf(a.length, 0.001), snappedf(b.length, 0.001)],
		"tracks": [a.get_track_count(), b.get_track_count()],
		"onlyOurs": only_ours,
		"onlyTheirs": only_theirs,
		"largest": differences.slice(0, top),
	}


static func _label(animation: Animation, track: int) -> String:
	return (
		"%s (%s)"
		% [
			animation.track_get_path(track),
			GodotDevCommon.TRACK_TYPES[animation.track_get_type(track)]
		]
	)


## The largest difference between two matching transform tracks over the shorter clip: metres for
## position and scale, degrees for rotation; empty for other track types.
static func _largest(a: Animation, track: int, b: Animation, other: int) -> Dictionary:
	var type := a.track_get_type(track)
	if (
		type
		not in [Animation.TYPE_POSITION_3D, Animation.TYPE_ROTATION_3D, Animation.TYPE_SCALE_3D]
	):
		return {}
	var length := minf(a.length, b.length)
	var most := 0.0
	var at := 0.0
	for sample: int in SAMPLES + 1:
		var time := length * sample / SAMPLES
		var change := 0.0
		match type:
			Animation.TYPE_POSITION_3D:
				change = a.position_track_interpolate(track, time).distance_to(
					b.position_track_interpolate(other, time)
				)
			Animation.TYPE_ROTATION_3D:
				change = rad_to_deg(
					a.rotation_track_interpolate(track, time).angle_to(
						b.rotation_track_interpolate(other, time)
					)
				)
			Animation.TYPE_SCALE_3D:
				change = a.scale_track_interpolate(track, time).distance_to(
					b.scale_track_interpolate(other, time)
				)
		if change > most:
			most = change
			at = time
	return {
		"track": _label(a, track),
		"max": snappedf(most, 0.0001),
		"at": snappedf(at, 0.001),
		"keys": [a.track_get_key_count(track), b.track_get_key_count(other)],
	}
