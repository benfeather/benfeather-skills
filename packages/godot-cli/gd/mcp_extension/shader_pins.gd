@tool
extends RefCounted
## Keeps a resave of a .tres to the shader parameters its ShaderMaterials held. Godot pins each
## uniform's default in a ShaderMaterial's parameters as soon as its property list is read, which
## every save does (ShaderMaterial::_get_property_list), so a resave writes every default and the
## material stops following later changes to its shader's defaults.

const SavedValues := preload("saved_values.gd")

## The prefix of a ShaderMaterial's parameter lines in a .tres.
const PARAMETER := "shader_parameter/"
## The section id this script gives a .tres's own resource, whose header is [resource].
const MAIN := "[resource]"


## [param after] without each parameter line Godot pinned: a line is dropped only in a section of
## [param sections] (each section's id after the save: {"was": its id before, "defaults": each
## parameter's default}), when the section didn't hold it in [param before], [param asked] (the
## call's values for the file's own resource) didn't set it, and it holds the shader's default. A
## parameter asked as null is dropped, un-pinning it. {"text", "dropped": the keys dropped}.
static func strip(
	before: String, after: String, sections: Dictionary, asked: Dictionary
) -> Dictionary:
	var held := _held(before)
	var lines := PackedStringArray()
	var dropped := PackedStringArray()
	var section := ""
	for line in after.replace("\r", "").split("\n"):
		if line.begins_with("["):
			section = _id(line)
		elif line.begins_with(PARAMETER) and sections.has(section):
			var key := line.get_slice(" = ", 0)
			var plan: Dictionary = sections[section]
			var was: PackedStringArray = held.get(plan["was"], PackedStringArray())
			if _pinned(
				key,
				line.trim_prefix(key + " = "),
				plan["defaults"],
				was,
				asked if section == MAIN else {}
			):
				dropped.append(key)
				continue
		lines.append(line)
	return {"text": "\n".join(lines), "dropped": dropped}


## Each ShaderMaterial saved into [param resource]'s file: itself, and those embedded in its saved
## properties.
static func materials(resource: Resource) -> Array[ShaderMaterial]:
	var found: Array[ShaderMaterial] = []
	var seen: Array[Resource] = []
	_collect(resource, true, found, seen)
	return found


## Each material's section id in the file: MAIN for [param root], else its scene unique id.
static func ids(materials_saved: Array[ShaderMaterial], root: Resource) -> Array[String]:
	var found: Array[String] = []
	for material in materials_saved:
		found.append(MAIN if material == root else material.get_scene_unique_id())
	return found


## The sections strip takes: each material's id after the save, keyed to its id before it
## ([param was], as ids gave it) and its shader's parameter defaults.
static func sections(
	materials_saved: Array[ShaderMaterial], was: Array[String], root: Resource
) -> Dictionary:
	var now := ids(materials_saved, root)
	var found := {}
	for index in materials_saved.size():
		found[now[index]] = {"was": was[index], "defaults": defaults(materials_saved[index])}
	return found


## Each parameter key of the material's shader, with the value the material pins for it.
static func defaults(material: ShaderMaterial) -> Dictionary[String, Variant]:
	var found: Dictionary[String, Variant] = {}
	if material.shader == null:
		return found
	var rid := material.shader.get_rid()
	for uniform: Dictionary in material.shader.get_shader_uniform_list():
		var name := str(uniform["name"])
		# The material pins exactly what the rendering server answers, null included.
		found[PARAMETER + name] = RenderingServer.shader_get_parameter_default(rid, name)
	return found


## Whether the parameter line is a pin to drop.
static func _pinned(
	key: String, text: String, defaults: Dictionary, held: PackedStringArray, asked: Dictionary
) -> bool:
	if asked.has(key):
		return asked[key] == null
	if key in held or not defaults.has(key):
		return false
	return SavedValues.same(defaults[key], str_to_var(text))


static func _collect(
	value: Variant, is_root: bool, found: Array[ShaderMaterial], seen: Array[Resource]
) -> void:
	if value is Array:
		for item: Variant in value:
			_collect(item, false, found, seen)
		return
	if not value is Resource or value in seen:
		return
	var resource: Resource = value
	var path := resource.resource_path
	if not is_root and not path.is_empty() and not "::" in path:
		return
	seen.append(resource)
	if resource is ShaderMaterial:
		found.append(resource)
	for entry: Dictionary in resource.get_property_list():
		if int(entry["usage"]) & PROPERTY_USAGE_STORAGE:
			_collect(resource.get(str(entry["name"])), false, found, seen)


## Each section's id in a .tres text, with the parameter keys it holds.
static func _held(text: String) -> Dictionary[String, PackedStringArray]:
	var held: Dictionary[String, PackedStringArray] = {}
	var section := ""
	for line in text.replace("\r", "").split("\n"):
		if line.begins_with("["):
			section = _id(line)
			held[section] = PackedStringArray()
		elif line.begins_with(PARAMETER) and held.has(section):
			# A PackedStringArray is a value: appending to the one read would change a copy.
			var keys: PackedStringArray = held[section]
			keys.append(line.get_slice(" = ", 0))
			held[section] = keys
	return held


## A section header's id: MAIN for [resource], the id attribute's value, or "".
static func _id(header: String) -> String:
	if header == MAIN:
		return MAIN
	var at := header.find(' id="')
	return header.substr(at + 5).get_slice('"', 0) if at >= 0 else ""
