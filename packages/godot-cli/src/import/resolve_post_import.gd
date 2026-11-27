extends SceneTree
## Load each post-import hook through Godot and report the project resources it keeps cached.


func _initialize() -> void:
	var args: PackedStringArray = OS.get_cmdline_user_args()
	var request: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(args[0]))
	var files: PackedStringArray = PackedStringArray(request["files"])
	var scripts: PackedStringArray = PackedStringArray(request["scripts"])
	var resolved: Dictionary[String, Dictionary] = {}
	for path: String in scripts:
		resolved[path] = _resolve(path, files)
	var output: FileAccess = FileAccess.open(args[1], FileAccess.WRITE)
	output.store_string(JSON.stringify(resolved))
	quit()


func _resolve(path: String, files: PackedStringArray) -> Dictionary:
	var resource: Resource = ResourceLoader.load(path)
	if not resource is Script or not resource.can_instantiate():
		return {"error": "could not load a valid script"}
	if not resource.is_tool():
		return {"error": "must be a tool script (add @tool in GDScript)"}
	if not ClassDB.is_parent_class(resource.get_instance_base_type(), &"EditorScenePostImport"):
		return {"error": "must extend EditorScenePostImport"}
	var dependencies: PackedStringArray = []
	for file: String in files:
		if file != path and ResourceLoader.has_cached(file):
			dependencies.append(file)
	return {"dependencies": dependencies}
