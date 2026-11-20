@tool
extends RefCounted
## godot_dev_editor.resource_write: sets and saves an existing .tres or .res resource's properties,
## and answers success only for a write that landed. It fits each value to the type its property or
## shader uniform declares, refusing the call before any change when one doesn't fit; keeps a
## ShaderMaterial's saved parameters to those it held and those set (shader_pins.gd); then reloads
## the saved file past the cache and fails naming each property whose saved value isn't the one
## asked for.

const ShaderPins := preload("shader_pins.gd")
const ValueFit := preload("value_fit.gd")

## The prefix of a ShaderMaterial uniform's property.
const UNIFORM := "shader_parameter/"
## The usage of an inspector header, which names no property.
const HEADERS := PROPERTY_USAGE_CATEGORY | PROPERTY_USAGE_GROUP | PROPERTY_USAGE_SUBGROUP


## {"ok": true, "data": the success's fields}, or {"ok": false, "code", "message", "hint"}.
## [param coerce] is the toolkit's wrapper reader, as ValueFit.fit takes it.
static func write(params: Dictionary, coerce: Callable) -> Dictionary:
	var path := str(params.get("file_path", ""))
	var refusal := _path_problem(path)
	if not refusal.is_empty():
		return _failure("INVALID_PATH", refusal, "Nothing was written.")
	var given: Variant = params.get("properties", {})
	if not given is Dictionary or (given as Dictionary).is_empty():
		return _failure("INVALID_PARAMS", "properties must be a non-empty object.", "")
	var resource := ResourceLoader.load(path)
	if resource == null:
		return _failure("NOT_A_RESOURCE", "%s isn't a readable resource." % path, "")
	var fitted := {}
	var problems := PackedStringArray()
	for key: String in given:
		var fit := _fit(resource, key, given[key], coerce)
		if fit["error"].is_empty():
			fitted[key] = fit["value"]
		else:
			problems.append("%s: %s" % [key, fit["error"]])
	if not problems.is_empty():
		var said := "; ".join(problems)
		return _failure("INVALID_VALUE", "%s left unchanged: %s." % [path, said], said)
	return _save(resource, path, fitted)


## Sets the fitted values, saves, unpins and checks what the saved file holds.
static func _save(resource: Resource, path: String, fitted: Dictionary) -> Dictionary:
	var text := path.get_extension().to_lower() == "tres"
	var before := FileAccess.get_file_as_string(path) if text else ""
	for key: String in fitted:
		resource.set(key, fitted[key])
	var saved := ResourceSaver.save(resource, path)
	if saved != OK:
		var said := "ResourceSaver.save returned %s" % error_string(saved)
		return _failure("SAVE_FAILED", "%s: %s." % [path, said], said)
	var dropped := PackedStringArray()
	if text:
		var kept := PackedStringArray(fitted.keys())
		var unpinned := ShaderPins.strip(before, FileAccess.get_file_as_string(path), kept)
		dropped = unpinned["dropped"]
		if not dropped.is_empty():
			var file := FileAccess.open(path, FileAccess.WRITE)
			file.store_string(unpinned["text"])
			file.close()
	ResourceLoader.load(path, "", ResourceLoader.CACHE_MODE_REPLACE)
	var problems := _unsaved(path, fitted)
	if not problems.is_empty():
		var said := "; ".join(problems)
		var message := "%s was saved without what was asked: %s." % [path, said]
		return _failure("SAVE_FAILED", message, said)
	var data := {"path": path, "resource_class": resource.get_class(), "written": fitted.keys()}
	data["unpinned"] = dropped
	return {"ok": true, "data": data}


## Each property whose value in the saved file, read past the cache, isn't the one asked for.
static func _unsaved(path: String, fitted: Dictionary) -> PackedStringArray:
	var fresh := ResourceLoader.load(path, "", ResourceLoader.CACHE_MODE_IGNORE)
	if fresh == null:
		return PackedStringArray(["the saved file doesn't load"])
	var problems := PackedStringArray()
	for key: String in fitted:
		var saved: Variant = fresh.get(key)
		if not _same(fitted[key], saved):
			problems.append("%s asked %s, saved %s" % [key, _shown(fitted[key]), _shown(saved)])
	return problems


## {"value", "error"}: the value fitted to the type the property or uniform declares.
static func _fit(resource: Resource, key: String, raw: Variant, coerce: Callable) -> Dictionary:
	if resource is ShaderMaterial and key.begins_with(UNIFORM):
		var shader: Shader = (resource as ShaderMaterial).shader
		var uniform := key.trim_prefix(UNIFORM)
		var declared := _declared(shader.get_shader_uniform_list(), uniform) if shader else {}
		if declared.is_empty():
			return {"value": null, "error": "the material's shader has no uniform %s" % uniform}
		return ValueFit.fit(raw, int(declared["type"]), coerce)
	var entry := _declared(resource.get_property_list(), key)
	# A compound key ("sources/0") reaches a slot set() handles but the property list may not show.
	if entry.is_empty() and not "/" in key:
		return {"value": null, "error": "%s has no property %s" % [resource.get_class(), key]}
	return ValueFit.fit(raw, int(entry.get("type", TYPE_NIL)), coerce)


## The list's entry for the name that isn't an inspector header, or {}.
static func _declared(list: Array[Dictionary], name: String) -> Dictionary:
	for entry in list:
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


## Whether the saved value is the one asked for: the same value, or the same text in the file.
static func _same(asked: Variant, saved: Variant) -> bool:
	if typeof(asked) != typeof(saved):
		return false
	if asked is Resource and saved is Resource:
		var same_file: bool = asked.resource_path == saved.resource_path
		return same_file and asked.get_class() == saved.get_class()
	return asked == saved or var_to_str(asked) == var_to_str(saved)


## A value as the message shows it.
static func _shown(value: Variant) -> String:
	if value == null:
		return "nothing"
	if value is Resource:
		return "%s(%s)" % [value.get_class(), value.resource_path]
	return var_to_str(value)


static func _failure(code: String, message: String, hint: String) -> Dictionary:
	return {"ok": false, "code": code, "message": message, "hint": hint}
