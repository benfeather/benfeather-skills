@tool
extends RefCounted
## godot_cli_editor.resource_write: sets and saves an existing .tres or .res resource's properties,
## and answers success only for a write that landed. It refuses, before any change, a resource the
## editor holds with saved properties the file on disk no longer has, and a value that doesn't fit
## the type its property or shader uniform declares; keeps a .tres ShaderMaterial's saved parameters
## to those it held, those set and those that aren't the shader's default (shader_pins.gd); then
## reloads the saved file past the cache and fails naming each property it doesn't hold as asked,
## the file and the editor's copy put back as they were. A new script is set first and keeps the
## stored properties it also holds (script_swap.gd); the rest are fitted to it.

const GodotCliSavedValues := preload("saved_values.gd")
const GodotCliScriptSwap := preload("script_swap.gd")
const GodotCliShaderPins := preload("shader_pins.gd")
const GodotCliToolkitReaders := preload("toolkit_readers.gd")
const GodotCliValueFit := preload("value_fit.gd")

## What to do when the editor's copy and the file disagree; editor_refresh doesn't reload a held
## resource, and saving the editor's copy would lose the file's change and, on a ShaderMaterial,
## pin every shader default (#139).
const REFRESH := (
	"Close and reopen what holds the file in the editor, such as its scene, so it reloads from"
	+ " disk; then retry. Don't save the editor's copy over it: that loses the file's change."
)


## {"ok": true, "data": the success's fields}, or {"ok": false, "code", "message", "hint"}.
## [param params] holds file_path, properties and, optionally, the type a new file would take.
static func write(params: Dictionary, readers: GodotCliToolkitReaders) -> Dictionary:
	var path := str(params.get("file_path", ""))
	var refusal := _path_problem(path)
	if not refusal.is_empty():
		return _failure("INVALID_PATH", refusal, "Nothing was written.")
	var given: Variant = params.get("properties", {})
	if not given is Dictionary or (given as Dictionary).is_empty():
		return _failure("INVALID_PARAMS", "properties must be a non-empty object.", "")
	var stale := _stale(path)
	if not stale.is_empty():
		return _failure("INVALID_STATE", stale, REFRESH)
	var resource := ResourceLoader.load(path)
	if resource == null:
		return _failure("NOT_A_RESOURCE", "%s isn't a readable resource." % path, "")
	var fitted := _fit_all(resource, given, readers)
	var problems: PackedStringArray = fitted["problems"]
	if not problems.is_empty():
		var said := "; ".join(problems)
		return _failure("INVALID_VALUE", "%s left unchanged: %s." % [path, said], said)
	var written := _save(resource, path, fitted["values"])
	if written["ok"]:
		var warnings: Array[String] = written["data"]["warnings"]
		warnings.append_array(fitted["warnings"])
		if params.has("type"):
			var ignored := "ignored type '%s': the file exists, and type only applies when creating"
			warnings.append(ignored % str(params["type"]))
	return written


## Why the editor's cached copy can't be saved over the file: a saved property differs from the
## file's, read past the cache, so one side's change would be lost. "" when it isn't held or agrees.
static func _stale(path: String) -> String:
	if not ResourceLoader.has_cached(path):
		return ""
	var on_disk := ResourceLoader.load(path, "", ResourceLoader.CACHE_MODE_IGNORE)
	if on_disk == null:
		return ""
	var differs := GodotCliSavedValues.first_difference(ResourceLoader.load(path), on_disk)
	if differs.is_empty():
		return ""
	return (
		"%s: the editor's copy and the file on disk differ at %s; nothing was written."
		% [path, differs]
	)


## {"values": each fitted value, the script and shader first; "problems"; "warnings"}.
static func _fit_all(
	resource: Resource, given: Dictionary, readers: GodotCliToolkitReaders
) -> Dictionary:
	var keys: Array = given.keys()
	# A uniform is looked up on the shader the call sets, and a property on the script it sets, so
	# those are fitted first.
	for first: String in ["shader", GodotCliScriptSwap.SCRIPT]:
		if keys.has(first):
			keys.erase(first)
			keys.push_front(first)
	var target: Object = resource
	var values := {}
	var problems := PackedStringArray()
	var warnings: Array[String] = []
	for key: String in keys:
		var fit: Dictionary
		if resource is ShaderMaterial and key.begins_with(GodotCliSavedValues.PARAMETER):
			var shader: Variant = values.get("shader", (resource as ShaderMaterial).shader)
			fit = _fit_uniform(
				shader, key.trim_prefix(GodotCliSavedValues.PARAMETER), given[key], readers
			)
		else:
			fit = GodotCliValueFit.fit_property(target, key, given[key], readers)
		if not str(fit["error"]).is_empty():
			problems.append("%s: %s" % [key, fit["error"]])
			continue
		values[key] = fit["value"]
		if key == GodotCliScriptSwap.SCRIPT and GodotCliScriptSwap.changes(resource, fit["value"]):
			target = GodotCliScriptSwap.probe(resource, fit["value"])
		if not str(fit.get("warning", "")).is_empty():
			warnings.append(str(fit["warning"]))
	return {"values": values, "problems": problems, "warnings": warnings}


## {"value", "error"}: the value fitted to the uniform's type; null un-pins the parameter.
static func _fit_uniform(
	shader: Variant, uniform: String, raw: Variant, readers: GodotCliToolkitReaders
) -> Dictionary:
	var list: Array = (shader as Shader).get_shader_uniform_list() if shader is Shader else []
	var declared := GodotCliValueFit.declared(list, uniform)
	if declared.is_empty():
		return {"value": null, "error": "the material's shader has no uniform %s" % uniform}
	if raw == null:
		return {"value": null, "error": ""}
	return GodotCliValueFit.fit_entry(raw, declared, readers)


## Sets the fitted values, saves, unpins and checks what the saved file holds; a save that fails
## the check puts the file and the editor's copy back as they were.
static func _save(resource: Resource, path: String, values: Dictionary) -> Dictionary:
	var text := path.get_extension().to_lower() == "tres"
	var original := FileAccess.get_file_as_bytes(path)
	var before := original.get_string_from_utf8() if text else ""
	var held := GodotCliScriptSwap.stored(resource)
	var warnings := _set_all(resource, values)
	var materials := GodotCliShaderPins.materials(resource)
	var was := GodotCliShaderPins.ids(materials, resource)
	var saved := ResourceSaver.save(resource, path)
	if saved != OK:
		var said := "ResourceSaver.save returned %s" % error_string(saved)
		return _failure("SAVE_FAILED", "%s: %s." % [path, said], said)
	var dropped := PackedStringArray()
	if text:
		var sections := GodotCliShaderPins.sections(materials, was, resource)
		var after := FileAccess.get_file_as_string(path)
		var unpinned := GodotCliShaderPins.strip(before, after, sections, values)
		dropped = unpinned["dropped"]
		if not dropped.is_empty():
			var file := FileAccess.open(path, FileAccess.WRITE)
			file.store_string(unpinned["text"])
			file.close()
	ResourceLoader.load(path, "", ResourceLoader.CACHE_MODE_REPLACE)
	var problems := _unsaved(path, values)
	if not problems.is_empty():
		_restore(resource, path, original, held)
		var said := "; ".join(problems)
		var message := "%s was saved without what was asked, and was put back: %s." % [path, said]
		return _failure("SAVE_FAILED", message, said)
	var data := {"path": path, "resource_class": resource.get_class(), "written": values.keys()}
	data["unpinned"] = dropped
	data["warnings"] = warnings
	return {"ok": true, "data": data}


## Writes the file's bytes back, and gives the editor's copy back the script and stored properties
## it [param held], so the two agree as they did.
static func _restore(
	resource: Resource, path: String, original: PackedByteArray, held: Dictionary
) -> void:
	var file := FileAccess.open(path, FileAccess.WRITE)
	file.store_buffer(original)
	file.close()
	var script := GodotCliScriptSwap.SCRIPT
	if resource.get_script() != held.get(script):
		resource.set_script(held.get(script))
	for name: String in held:
		if name != script:
			resource.set(name, held[name])


## Sets the fitted values, a new script first so it keeps the stored properties it holds; warns
## naming those it doesn't.
static func _set_all(resource: Resource, values: Dictionary) -> Array[String]:
	var warnings: Array[String] = []
	var script := GodotCliScriptSwap.SCRIPT
	if values.has(script) and GodotCliScriptSwap.changes(resource, values[script]):
		var lost := GodotCliScriptSwap.swap(resource, values[script], values)
		if not lost.is_empty():
			var said := "the new script doesn't hold %s, so their saved values were dropped"
			warnings.append(said % ", ".join(lost))
	for key: String in values:
		if key != script:
			resource.set(key, values[key])
	return warnings


## Each property whose value in the saved file, read past the cache, isn't the one asked for. A
## uniform asked as null is to hold its shader's default.
static func _unsaved(path: String, values: Dictionary) -> PackedStringArray:
	var fresh := ResourceLoader.load(path, "", ResourceLoader.CACHE_MODE_IGNORE)
	if fresh == null:
		return PackedStringArray(["the saved file doesn't load"])
	# Reading the property list maps a ShaderMaterial's parameters, so get() reaches them.
	fresh.get_property_list()
	var defaults: Dictionary = {}
	if fresh is ShaderMaterial:
		defaults = GodotCliSavedValues.shader_defaults(fresh)
	var problems := PackedStringArray()
	for key: String in values:
		var asked: Variant = values[key]
		if asked == null and defaults.has(key):
			asked = defaults[key]
		var saved: Variant = fresh.get(key)
		if not GodotCliSavedValues.same(asked, saved):
			var shown := [key, GodotCliSavedValues.shown(asked), GodotCliSavedValues.shown(saved)]
			problems.append("%s asked %s, saved %s" % shown)
	return problems


## Why the path can't be written, or "".
static func _path_problem(path: String) -> String:
	if not path.begins_with("res://") or ".." in path:
		return "file_path must be a res:// path inside the project (got '%s')." % path
	if not path.get_extension().to_lower() in ["tres", "res"]:
		return "godot_cli_editor.resource_write writes .tres and .res files (got %s)." % path
	if not FileAccess.file_exists(path):
		return "%s doesn't exist; resource_write with a type creates it." % path
	return ""


static func _failure(code: String, message: String, hint: String) -> Dictionary:
	return {"ok": false, "code": code, "message": message, "hint": hint}
