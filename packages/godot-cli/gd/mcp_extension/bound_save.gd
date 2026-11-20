@tool
extends RefCounted
## godot_dev_editor.save_scene: saves the edited scene only while it is the scene named and holds
## the exact replacement godot_dev_editor.replace_instance made, then checks the file on disk took
## it.

const ScenePaths := preload("scene_paths.gd")
const SceneStates := preload("scene_state.gd")


## Saves the edited scene once the filesystem is idle and the dispatch frame is left, refusing
## unless it is still the scene named and holds the exact replacement, then checks the file on disk
## took it.
static func save_scene(params: Dictionary) -> Dictionary:
	var scene := str(params.get("scene", ""))
	var refusal := _guard(params)
	if not refusal.is_empty():
		return SceneStates.failed(refusal, SceneStates.UNKNOWN)
	var before := FileAccess.get_md5(scene)
	if not await MCPToolkitSafeSceneOps.wait_for_scan_idle():
		return _unsaved(params, before, "the filesystem is still scanning")
	await (Engine.get_main_loop() as SceneTree).process_frame
	refusal = _guard(params)
	if not refusal.is_empty():
		return SceneStates.failed(refusal, SceneStates.UNKNOWN)
	# The toolkit's save guards the save's re-entrant main-loop pump. It yields one more frame
	# first, a gap the check of the written file below covers.
	var saved := await MCPToolkitSafeSceneOps.save_scene()
	var problem := (
		_problem(params)
		if bool(saved.get("success", false))
		else str(saved.get("error", "the save failed"))
	)
	if not problem.is_empty():
		return _unsaved(params, before, problem)
	return MCPToolkitSuccess.ok({"saved": scene})


## The refusal of a save whose scene isn't the edited one or doesn't hold the replacement, or {}.
static func _guard(params: Dictionary) -> Dictionary:
	var scene := str(params.get("scene", ""))
	var root := EditorInterface.get_edited_scene_root()
	if root == null or ScenePaths.canonical(root.scene_file_path) != ScenePaths.canonical(scene):
		return MCPToolkitError.fail(
			"NO_SCENE", "%s is no longer the edited scene; not saved." % scene
		)
	var node_path := str(params.get("node_path", ""))
	var node := root.get_node_or_null(NodePath(node_path))
	var replacement := str(params.get("replacement", "")).to_int()
	var new_scene := ScenePaths.canonical(str(params.get("new_scene", "")))
	if (
		node == null
		or node.get_instance_id() != replacement
		or ScenePaths.canonical(node.scene_file_path) != new_scene
	):
		var message := (
			"%s's %s is no longer the replacement replace_instance made; it was undone or "
			+ "changed. Not saved."
		)
		return MCPToolkitError.fail("INVALID_STATE", message % [scene, node_path])
	return {}


## What keeps the replacement from being saved: the editor no longer holding it or still holding
## unsaved changes, or the file on disk not instancing the new scene at the node's path; "" when
## none does. The file's bytes needn't change, as a save from outside after the replacement may have
## written them already; and Godot 4.6's save_scene can return OK after a failed write, so the file
## is read back.
static func _problem(params: Dictionary) -> String:
	var scene := str(params.get("scene", ""))
	if not _guard(params).is_empty():
		return "the replacement left the scene during the save"
	if ScenePaths.is_unsaved(scene):
		return "the scene still has unsaved changes"
	var packed := (
		ResourceLoader.load(scene, "PackedScene", ResourceLoader.CACHE_MODE_IGNORE) as PackedScene
	)
	if packed == null:
		return "the written file doesn't load"
	# The guard held, so the node is there; its canonical path matches the file's however it was
	# named.
	var root := EditorInterface.get_edited_scene_root()
	var node_path := str(
		root.get_path_to(root.get_node(NodePath(str(params.get("node_path", "")))))
	)
	var new_scene := ScenePaths.canonical(str(params.get("new_scene", "")))
	var state := packed.get_state()
	for index: int in state.get_node_count():
		if ScenePaths.from_root(state.get_node_path(index)) == node_path:
			var instance := state.get_node_instance(index)
			if instance != null and ScenePaths.canonical(instance.resource_path) == new_scene:
				return ""
	return "the written file doesn't instance the new scene at %s" % node_path


## A failed save's error, its scene_state replaced_unsaved only when the editor still holds the
## replacement and the file is as it was.
static func _unsaved(params: Dictionary, before: String, problem: String) -> Dictionary:
	var scene := str(params.get("scene", ""))
	var error := MCPToolkitError.fail("SAVE_FAILED", "Saving %s failed: %s." % [scene, problem])
	var is_confirmed := _guard(params).is_empty() and FileAccess.get_md5(scene) == before
	return SceneStates.failed(
		error, SceneStates.REPLACED_UNSAVED if is_confirmed else SceneStates.UNKNOWN
	)
