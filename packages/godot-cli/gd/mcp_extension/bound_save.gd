@tool
extends RefCounted
## godot_dev_editor.save_scene: saves the edited scene only while it is the scene named and holds
## the exact replacement godot_dev_editor.replace_instance made, then checks the file on disk took
## it.

const GodotDevSaveProof := preload("save_proof.gd")
const GodotDevScenePaths := preload("scene_paths.gd")
const GodotDevSceneStates := preload("scene_state.gd")


## Saves the edited scene once the filesystem is idle and the dispatch frame is left, refusing
## unless it is still the scene named and holds the exact replacement, then checks the file on disk
## took it.
static func save_scene(params: Dictionary) -> Dictionary:
	var scene := str(params.get("scene", ""))
	var refusal := guard(EditorInterface.get_edited_scene_root(), params)
	if not refusal.is_empty():
		return GodotDevSceneStates.failed(refusal, GodotDevSceneStates.UNKNOWN)
	var proof := GodotDevSaveProof.new()
	proof.read_before(scene)
	if not await MCPToolkitSafeSceneOps.wait_for_scan_idle():
		return _unsaved(params, proof, "the filesystem is still scanning")
	await (Engine.get_main_loop() as SceneTree).process_frame
	refusal = guard(EditorInterface.get_edited_scene_root(), params)
	if not refusal.is_empty():
		return GodotDevSceneStates.failed(refusal, GodotDevSceneStates.UNKNOWN)
	# The toolkit's save guards the save's re-entrant main-loop pump. It yields one more frame
	# first, a gap the check of the written file below covers.
	var saved := await MCPToolkitSafeSceneOps.save_scene()
	proof.read_after(scene)
	var problem := (
		written_problem(EditorInterface.get_edited_scene_root(), params, proof)
		if bool(saved.get("success", false))
		else str(saved.get("error", "the save failed"))
	)
	if not problem.is_empty():
		return _unsaved(params, proof, problem)
	return MCPToolkitSuccess.ok({"saved": scene})


## The refusal of a save whose scene, under the edited root given, isn't the edited one or doesn't
## hold the replacement, or {}.
static func guard(root: Node, params: Dictionary) -> Dictionary:
	var scene := str(params.get("scene", ""))
	if (
		root == null
		or GodotDevScenePaths.canonical(root.scene_file_path) != GodotDevScenePaths.canonical(scene)
	):
		return MCPToolkitError.fail(
			"NO_SCENE", "%s is no longer the edited scene; not saved." % scene
		)
	var node_path := str(params.get("node_path", ""))
	var node := root.get_node_or_null(NodePath(node_path))
	var replacement := str(params.get("replacement", "")).to_int()
	var new_scene := GodotDevScenePaths.canonical(str(params.get("new_scene", "")))
	if (
		node == null
		or node.get_instance_id() != replacement
		or GodotDevScenePaths.canonical(node.scene_file_path) != new_scene
	):
		var message := (
			"%s's %s is no longer the replacement replace_instance made; it was undone or "
			+ "changed. Not saved."
		)
		return MCPToolkitError.fail("INVALID_STATE", message % [scene, node_path])
	return {}


## What keeps the replacement from counting as saved, under the edited root given: the root no
## longer holding it, no proof the file was written (GodotDevSaveProof), or the file on disk not
## instancing the new scene at the node's path; "" when none does. Godot 4.6's save_scene can return
## OK after a failed write, so the file is read back.
static func written_problem(root: Node, params: Dictionary, proof: GodotDevSaveProof) -> String:
	var scene := str(params.get("scene", ""))
	if not guard(root, params).is_empty():
		return "the replacement left the scene during the save"
	var unproven := proof.problem()
	if not unproven.is_empty():
		return unproven
	var packed := (
		ResourceLoader.load(scene, "PackedScene", ResourceLoader.CACHE_MODE_IGNORE) as PackedScene
	)
	if packed == null:
		return "the written file doesn't load"
	# The guard held, so the node is there; its canonical path matches the file's however it was
	# named.
	var node_path := str(
		root.get_path_to(root.get_node(NodePath(str(params.get("node_path", "")))))
	)
	var new_scene := GodotDevScenePaths.canonical(str(params.get("new_scene", "")))
	var state := packed.get_state()
	for index: int in state.get_node_count():
		if GodotDevScenePaths.from_root(state.get_node_path(index)) == node_path:
			var instance := state.get_node_instance(index)
			if (
				instance != null
				and GodotDevScenePaths.canonical(instance.resource_path) == new_scene
			):
				return ""
	return "the written file doesn't instance the new scene at %s" % node_path


## A failed save's error, its scene_state replaced_unsaved only when the editor still holds the
## replacement and the file is as it was.
static func _unsaved(params: Dictionary, proof: GodotDevSaveProof, problem: String) -> Dictionary:
	var scene := str(params.get("scene", ""))
	var error := MCPToolkitError.fail("SAVE_FAILED", "Saving %s failed: %s." % [scene, problem])
	var is_confirmed := (
		guard(EditorInterface.get_edited_scene_root(), params).is_empty()
		and FileAccess.get_md5(scene) == proof.md5_before
	)
	return GodotDevSceneStates.failed(
		error, GodotDevSceneStates.REPLACED_UNSAVED if is_confirmed else GodotDevSceneStates.UNKNOWN
	)
