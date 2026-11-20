@tool
extends RefCounted
## Paths as the editor and SceneState name them: canonical res:// paths, UIDs, dependencies, and
## node paths from a scene's root.


## A path as res:// with no "." or ".." segments, a known uid:// as the path it names.
static func canonical(path: String) -> String:
	var uid_path := _uid_path(path)
	return (
		uid_path if not uid_path.is_empty() else ProjectSettings.localize_path(path).simplify_path()
	)


## Whether a resource, by canonical path, depends on the scene, directly or through its
## dependencies'.
static func depends_on(path: String, scene: String, seen: Dictionary[String, bool]) -> bool:
	for entry: String in ResourceLoader.get_dependencies(path):
		var dependency := _dependency_path(entry)
		if dependency == scene:
			return true
		if not seen.has(dependency):
			seen[dependency] = true
			if depends_on(dependency, scene, seen):
				return true
	return false


## Whether the scene has unsaved changes. Godot below 4.7 binds no query, so there it reads as
## saved.
static func is_unsaved(scene: String) -> bool:
	if not EditorInterface.has_method(&"get_unsaved_scenes"):
		return false
	var unsaved: PackedStringArray = EditorInterface.call(&"get_unsaved_scenes")
	return scene in unsaved


## A SceneState path ("." or "./A/B") as a path from the scene root ("." or "A/B").
static func from_root(path: NodePath) -> String:
	return str(path).trim_prefix("./")


## The path from the scene root that a relative reference from a node, at a path from the root,
## names; "" for an absolute reference or one that leaves the scene.
static func resolve(from: String, reference: NodePath) -> String:
	if reference.is_absolute():
		return ""
	var parts: Array[String] = []
	if from != ".":
		parts.assign(from.split("/"))
	# Subnames (":property") name no node, so only the names count.
	for part: String in str(reference.get_concatenated_names()).split("/"):
		if part == "..":
			if parts.is_empty():
				return ""
			parts.pop_back()
		elif part != "." and not part.is_empty():
			parts.append(part)
	return "." if parts.is_empty() else "/".join(PackedStringArray(parts))


## The node and every descendant, internal ones included.
static func subtree(node: Node) -> Array[Node]:
	var nodes: Array[Node] = [node]
	for child: Node in node.get_children(true):
		nodes.append_array(subtree(child))
	return nodes


## The canonical path Godot loads a dependency entry from: "uid::type::path" loads by its UID when
## the UID is known, and falls back to the path; a bare entry is a path.
static func _dependency_path(entry: String) -> String:
	var parts: Array[String] = []
	parts.assign(entry.split("::"))
	var uid_path := _uid_path(parts[0])
	return uid_path if not uid_path.is_empty() else canonical(parts[parts.size() - 1])


## The canonical path a uid:// names, or "" for anything else and an unknown UID.
static func _uid_path(text: String) -> String:
	if not text.begins_with("uid://"):
		return ""
	var id := ResourceUID.text_to_id(text)
	if id == ResourceUID.INVALID_ID or not ResourceUID.has_id(id):
		return ""
	return ProjectSettings.localize_path(ResourceUID.get_id_path(id)).simplify_path()
