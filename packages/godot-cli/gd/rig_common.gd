extends RefCounted
## What godot-dev's rig runners share: reading the job, loading a scene or animation resource
## without adding it to the tree, naming its clips, and showing values short. Jobs and results are
## JSON, so their Dictionaries and Arrays stay untyped.

const VALUE_CHARS := 120
const TRACK_TYPES: Array[String] = [
	"value",
	"position",
	"rotation",
	"scale",
	"blend_shape",
	"method",
	"bezier",
	"audio",
	"animation",
]
const LOOP_MODES: Array[String] = ["none", "linear", "pingpong"]


## The job file named by $GODOT_DEV_JOB, or an empty Dictionary when it can't be read.
static func read_job() -> Dictionary:
	var job: Variant = JSON.parse_string(
		FileAccess.get_file_as_string(OS.get_environment("GODOT_DEV_JOB"))
	)
	return job if job is Dictionary else {}


## Writes the result where the job asks, as JSON.
static func write_result(job: Dictionary, result: Dictionary) -> void:
	var file := FileAccess.open(String(job.get("result", "")), FileAccess.WRITE)
	if file != null:
		file.store_string(JSON.stringify(result))
		file.close()


## The resource at path instanced when it is a scene, else as loaded; null when nothing loads.
static func load_target(path: String) -> Object:
	var resource := load(path)
	if resource is PackedScene:
		return (resource as PackedScene).instantiate()
	return resource


## Every clip the target holds, "library/clip" (or "clip" in the default library) to its Animation,
## prefixed with the player's path when the scene has several players.
static func clips_of(target: Object, file: String) -> Dictionary:
	var found := {}
	if target is Animation:
		found[file.get_file().get_basename()] = target
	elif target is AnimationLibrary:
		_add_library(found, "", "", target as AnimationLibrary)
	elif target is Node:
		var root := target as Node
		var players := root.find_children("*", "AnimationPlayer", true, false)
		for node: Node in players:
			var prefix: String = "%s:" % root.get_path_to(node) if players.size() > 1 else ""
			var player := node as AnimationPlayer
			for library_name: StringName in player.get_animation_library_list():
				_add_library(
					found, prefix, String(library_name), player.get_animation_library(library_name)
				)
	return found


static func _add_library(
	found: Dictionary, prefix: String, library_name: String, library: AnimationLibrary
) -> void:
	for clip: StringName in library.get_animation_list():
		var key: String = (
			String(clip) if library_name.is_empty() else "%s/%s" % [library_name, clip]
		)
		found[prefix + key] = library.get_animation(clip)


## The names of the bones without a parent in each of the target's skeletons.
static func root_bones(target: Object) -> Array[String]:
	var found: Array[String] = []
	if target is Node:
		for node: Node in (target as Node).find_children("*", "Skeleton3D", true, false):
			var skeleton := node as Skeleton3D
			for bone: int in skeleton.get_parentless_bones():
				found.append(skeleton.get_bone_name(bone))
	return found


## Frees a target that load_target instanced; resources free themselves.
static func release(target: Object) -> void:
	if target is Node:
		(target as Node).free()


static func vector(value: Vector3) -> Array:
	return [snappedf(value.x, 0.0001), snappedf(value.y, 0.0001), snappedf(value.z, 0.0001)]


## A rotation as Euler degrees (YXZ, Godot's default order).
static func degrees(rotation: Quaternion) -> Array:
	var euler := rotation.get_euler() * (180.0 / PI)
	return [snappedf(euler.x, 0.01), snappedf(euler.y, 0.01), snappedf(euler.z, 0.01)]


## A value short enough to read: vectors and rotations rounded, anything else cut at VALUE_CHARS.
static func show(value: Variant) -> String:
	if value is Vector3:
		return str(vector(value))
	if value is Quaternion:
		return "euler %s deg" % str(degrees(value))
	if value is Resource:
		var resource: Resource = value
		return (
			resource.resource_path
			if not resource.resource_path.is_empty()
			else "<%s>" % resource.get_class()
		)
	var text := var_to_str(value).replace("\n", " ")
	return text if text.length() <= VALUE_CHARS else text.substr(0, VALUE_CHARS) + "..."


## Whether name matches a filter: empty passes all, else a glob such as *Hand*.
static func matches(name: String, filter: String) -> bool:
	return filter.is_empty() or name.matchn(filter)


## Whether a bone matches a glob or a comma-separated list of globs.
static func matches_bone(subject: String, filter: String) -> bool:
	if matches(subject, filter):
		return true
	var patterns := filter.trim_prefix("{").trim_suffix("}").split(",")
	for pattern: String in patterns:
		if subject.matchn(pattern.strip_edges()):
			return true
	return false
