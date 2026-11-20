@tool
extends RefCounted
## godot_dev_editor.resource_write: sets and saves an existing .tres or .res resource's properties,
## and answers success only for a write that landed. It refuses, before any change, a resource the
## editor holds with saved properties the file on disk no longer has, and a value that doesn't fit
## the type its property or shader uniform declares; keeps a .tres ShaderMaterial's saved parameters
## to those it held, those set and those that aren't the shader's default (shader_pins.gd); then
## reloads the saved file past the cache and fails naming each property it doesn't hold as asked.

const SavedValues := preload("saved_values.gd")
const ShaderPins := preload("shader_pins.gd")
const ToolkitReaders := preload("toolkit_readers.gd")
const ValueFit := preload("value_fit.gd")

## The prefix of a ShaderMaterial uniform's property.
const UNIFORM := "shader_parameter/"
## The usage of an inspector header, which names no property.
const HEADERS := PROPERTY_USAGE_CATEGORY | PROPERTY_USAGE_GROUP | PROPERTY_USAGE_SUBGROUP
## What to do when the editor's copy and the file disagree; editor_refresh doesn't reload a held
## resource.
const REFRESH := "Reopen what holds the file in the editor to reload it, or save its copy; retry."


## {"ok": true, "data": the success's fields}, or {"ok": false, "code", "message", "hint"}.
## [param params] holds file_path, properties and, optionally, the type a new file would take.
static func write(params: Dictionary, readers: ToolkitReaders) -> Dictionary:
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
		var warnings: Array[String] = fitted["warnings"]
		if params.has("type"):
			var ignored := "ignored type '%s': the file exists, and type only applies when creating"
			warnings.append(ignored % str(params["type"]))
		written["data"]["warnings"] = warnings
	return written


## Why the editor's cached copy can't be saved over the file: a saved property differs from the
## file's, read past the cache, so one side's change would be lost. "" when it isn't held or agrees.
static func _stale(path: String) -> String:
	if not ResourceLoader.has_cached(path):
		return ""
	var on_disk := ResourceLoader.load(path, "", ResourceLoader.CACHE_MODE_IGNORE)
	if on_disk == null:
		return ""
	var differs := SavedValues.first_difference(ResourceLoader.load(path), on_disk)
	if differs.is_empty():
		return ""
	return (
		"%s: the editor's copy and the file on disk differ at %s; nothing was written."
		% [path, differs]
	)


## {"values": each fitted value, the shader first; "problems"; "warnings"}.
static func _fit_all(resource: Resource, given: Dictionary, readers: ToolkitReaders) -> Dictionary:
	var keys: Array = given.keys()
	# A uniform is looked up on the shader the call sets, so the shader is fitted first.
	if keys.has("shader"):
		keys.erase("shader")
		keys.push_front("shader")
	var values := {}
	var problems := PackedStringArray()
	var warnings: Array[String] = []
	for key: String in keys:
		var fit: Dictionary
		if resource is ShaderMaterial and key.begins_with(UNIFORM):
			var shader: Variant = values.get("shader", (resource as ShaderMaterial).shader)
			fit = _fit_uniform(shader, key.trim_prefix(UNIFORM), given[key], readers)
		else:
			fit = _fit_property(resource, key, given[key], readers)
		if not str(fit["error"]).is_empty():
			problems.append("%s: %s" % [key, fit["error"]])
			continue
		values[key] = fit["value"]
		if not str(fit.get("warning", "")).is_empty():
			warnings.append(str(fit["warning"]))
	return {"values": values, "problems": problems, "warnings": warnings}


## {"value", "error"}: the value fitted to the uniform's type; null un-pins the parameter.
static func _fit_uniform(
	shader: Variant, uniform: String, raw: Variant, readers: ToolkitReaders
) -> Dictionary:
	var declared := (
		_declared((shader as Shader).get_shader_uniform_list(), uniform) if shader is Shader else {}
	)
	if declared.is_empty():
		return {"value": null, "error": "the material's shader has no uniform %s" % uniform}
	if raw == null:
		return {"value": null, "error": ""}
	return ValueFit.fit(raw, int(declared["type"]), readers)


## {"value", "error", "warning"}: the value fitted to the property's declared type, then by the
## toolkit's fitter, which types an array the property declares typed.
static func _fit_property(
	resource: Resource, key: String, raw: Variant, readers: ToolkitReaders
) -> Dictionary:
	var entry := _declared(resource.get_property_list(), key)
	if entry.is_empty():
		# A compound key ("sources/0") reaches a slot set() handles but the property list may omit.
		if "/" in key:
			return ValueFit.fit(raw, TYPE_NIL, readers)
		return {"value": null, "error": "%s has no property %s" % [resource.get_class(), key]}
	var fit := ValueFit.fit(raw, int(entry["type"]), readers)
	if not str(fit["error"]).is_empty():
		return fit
	return readers.fit_declared.call(resource, key, fit["value"])


## Sets the fitted values, saves, unpins and checks what the saved file holds.
static func _save(resource: Resource, path: String, values: Dictionary) -> Dictionary:
	var text := path.get_extension().to_lower() == "tres"
	var before := FileAccess.get_file_as_string(path) if text else ""
	for key: String in values:
		resource.set(key, values[key])
	var materials := ShaderPins.materials(resource)
	var was := ShaderPins.ids(materials, resource)
	var saved := ResourceSaver.save(resource, path)
	if saved != OK:
		var said := "ResourceSaver.save returned %s" % error_string(saved)
		return _failure("SAVE_FAILED", "%s: %s." % [path, said], said)
	var dropped := PackedStringArray()
	if text:
		var sections := ShaderPins.sections(materials, was, resource)
		var after := FileAccess.get_file_as_string(path)
		var unpinned := ShaderPins.strip(before, after, sections, values)
		dropped = unpinned["dropped"]
		if not dropped.is_empty():
			var file := FileAccess.open(path, FileAccess.WRITE)
			file.store_string(unpinned["text"])
			file.close()
	ResourceLoader.load(path, "", ResourceLoader.CACHE_MODE_REPLACE)
	var problems := _unsaved(path, values)
	if not problems.is_empty():
		var said := "; ".join(problems)
		var message := "%s was saved without what was asked: %s." % [path, said]
		return _failure("SAVE_FAILED", message, said)
	var data := {"path": path, "resource_class": resource.get_class(), "written": values.keys()}
	data["unpinned"] = dropped
	return {"ok": true, "data": data}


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
		defaults = ShaderPins.defaults(fresh)
	var problems := PackedStringArray()
	for key: String in values:
		var asked: Variant = values[key]
		if asked == null and defaults.has(key):
			asked = defaults[key]
		var saved: Variant = fresh.get(key)
		if not SavedValues.same(asked, saved):
			var shown := [key, SavedValues.shown(asked), SavedValues.shown(saved)]
			problems.append("%s asked %s, saved %s" % shown)
	return problems


## The list's entry for the name that isn't an inspector header, or {}.
static func _declared(list: Array, name: String) -> Dictionary:
	for entry: Dictionary in list:
		if entry["name"] == name and (int(entry.get("usage", 0)) & HEADERS) == 0:
			return entry
	return {}


## Why the path can't be written, or "".
static func _path_problem(path: String) -> String:
	if not path.begins_with("res://") or ".." in path:
		return "file_path must be a res:// path inside the project (got '%s')." % path
	if not path.get_extension().to_lower() in ["tres", "res"]:
		return "godot_dev_editor.resource_write writes .tres and .res files (got %s)." % path
	if not FileAccess.file_exists(path):
		return "%s doesn't exist; resource_write with a type creates it." % path
	return ""


static func _failure(code: String, message: String, hint: String) -> Dictionary:
	return {"ok": false, "code": code, "message": message, "hint": hint}
