extends RefCounted
## godot_dev_editor.reimport: has the editor reimport sources through their importers, as the
## FileSystem dock's Reimport does, once its filesystem is neither scanning nor importing, since
## reimport_files refuses a call made mid-import and a scan's own import would race it. godot-dev
## reimports a changed post-import script's sources with it, after a rescan has reloaded the script
## and its helpers, and reads each source's import afterwards.


## The command's description, input schema and timeout.
static func options() -> MCPToolkitExtensionOptions:
	var about := (
		"Reimport res:// sources through their importers, as the FileSystem dock's Reimport "
		+ "does, once the editor's filesystem is neither scanning nor importing."
	)
	var made := MCPToolkitExtensionOptions.new(about)
	var properties := {
		"files":
		{
			"type": "array",
			"items": {"type": "string"},
			"description": "The res:// sources, each beside its .import file.",
		},
	}
	made.with_input_schema({"type": "object", "properties": properties, "required": ["files"]})
	made.mark_destructive().with_timeout_ms(120_000)
	return made


## Reimports the sources params.files names, waiting first for the editor's filesystem to settle;
## fails NOT_FOUND, reimporting nothing, when a source has no .import file.
static func reimport(params: Dictionary) -> Dictionary:
	var paths := PackedStringArray()
	for file: Variant in params.get("files", []):
		var path := str(file)
		if not path.begins_with("res://") or not FileAccess.file_exists(path + ".import"):
			var missing := "%s is no imported source: it has no .import file." % path
			return MCPToolkitError.fail("NOT_FOUND", missing)
		paths.append(path)
	var files := EditorInterface.get_resource_filesystem()
	var tree := Engine.get_main_loop() as SceneTree
	while files.is_scanning() or files.is_importing():
		await tree.process_frame
	files.reimport_files(paths)
	return MCPToolkitSuccess.ok({"reimported": paths})
