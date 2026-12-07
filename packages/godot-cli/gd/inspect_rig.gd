extends SceneTree
## godot-dev's runner for `scene rig`: instances the scene named in the job file at $GODOT_DEV_JOB,
## without adding it to the tree (so no node's _ready runs), and writes its skeletons (bones,
## parents, rest poses), mesh instances (skins, skeletons, materials), bone attachments and
## AnimationPlayers (libraries and clips) as JSON to the job's `result` path.

const GodotDevCommon := preload("res://godot_dev_tools/rig_common.gd")


func _initialize() -> void:
	_run.call_deferred()


func _run() -> void:
	var job := GodotDevCommon.read_job()
	var result := {"ok": false, "error": ""}
	var target := GodotDevCommon.load_target(String(job.get("scene", "")))
	if not target is Node:
		result.error = "can't instance %s as a scene" % job.get("scene", "")
		printerr("ERROR: godot-dev: " + result.error)
	else:
		var root := target as Node
		var fields := {
			"ok": true,
			"skeletons": _skeletons(root),
			"meshes": _meshes(root),
			"attachments": _attachments(root),
			"players": _players(root),
		}
		result.merge(fields, true)
	GodotDevCommon.release(target)
	GodotDevCommon.write_result(job, result)
	quit(0 if result.ok else 1)


func _skeletons(root: Node) -> Array:
	var found: Array = []
	for node: Node in root.find_children("*", "Skeleton3D", true, false):
		var skeleton := node as Skeleton3D
		var bones: Array = []
		var globals: Array[Transform3D] = []
		for bone: int in skeleton.get_bone_count():
			var parent := skeleton.get_bone_parent(bone)
			var rest := skeleton.get_bone_rest(bone)
			# Parents come before their children, so each global rest builds on its parent's.
			globals.append(rest if parent < 0 else globals[parent] * rest)
			var bone_info := {
				"index": bone,
				"name": skeleton.get_bone_name(bone),
				"parent": skeleton.get_bone_name(parent) if parent >= 0 else "",
				"depth": _depth(skeleton, bone),
				"origin": GodotDevCommon.vector(rest.origin),
				"rotation": GodotDevCommon.degrees(rest.basis.get_rotation_quaternion()),
				"scale": GodotDevCommon.vector(rest.basis.get_scale()),
				"global": GodotDevCommon.vector(globals[bone].origin),
			}
			bones.append(bone_info)
		var entry := {
			"path": String(root.get_path_to(skeleton)),
			"motionScale": skeleton.motion_scale,
			"bones": bones,
		}
		found.append(entry)
	return found


func _depth(skeleton: Skeleton3D, bone: int) -> int:
	var depth := 0
	var parent := skeleton.get_bone_parent(bone)
	while parent >= 0:
		depth += 1
		parent = skeleton.get_bone_parent(parent)
	return depth


func _meshes(root: Node) -> Array:
	var found: Array = []
	for node: Node in root.find_children("*", "MeshInstance3D", true, false):
		var instance := node as MeshInstance3D
		var materials: Array = []
		var surfaces: int = instance.mesh.get_surface_count() if instance.mesh != null else 0
		for surface: int in surfaces:
			var material := instance.get_active_material(surface)
			materials.append(material.resource_name if material != null else "")
		var entry := {
			"path": String(root.get_path_to(instance)),
			"skinned":
			(
				instance.skin != null
				or (instance.mesh is ArrayMesh and _has_bones(instance.mesh as ArrayMesh))
			),
			"skeleton": String(instance.skeleton),
			"surfaces": surfaces,
			"materials": materials,
			"blendShapes":
			(
				(instance.mesh as ArrayMesh).get_blend_shape_count()
				if instance.mesh is ArrayMesh
				else 0
			),
		}
		found.append(entry)
	return found


func _has_bones(mesh: ArrayMesh) -> bool:
	for surface: int in mesh.get_surface_count():
		if mesh.surface_get_format(surface) & Mesh.ARRAY_FORMAT_BONES:
			return true
	return false


func _attachments(root: Node) -> Array:
	var found: Array = []
	for node: Node in root.find_children("*", "BoneAttachment3D", true, false):
		var attachment := node as BoneAttachment3D
		found.append({"path": String(root.get_path_to(attachment)), "bone": attachment.bone_name})
	return found


func _players(root: Node) -> Array:
	var found: Array = []
	for node: Node in root.find_children("*", "AnimationPlayer", true, false):
		var player := node as AnimationPlayer
		var libraries: Array = []
		for library_name: StringName in player.get_animation_library_list():
			var library := player.get_animation_library(library_name)
			var clips: Array = []
			for clip: StringName in library.get_animation_list():
				var animation := library.get_animation(clip)
				var clip_entry := {
					"name": String(clip),
					"length": snappedf(animation.length, 0.001),
					"loop": GodotDevCommon.LOOP_MODES[animation.loop_mode],
					"tracks": animation.get_track_count(),
				}
				clips.append(clip_entry)
			libraries.append({"name": String(library_name), "clips": clips})
		var entry := {
			"path": String(root.get_path_to(player)),
			"root": String(player.root_node),
			"libraries": libraries,
		}
		found.append(entry)
	return found
