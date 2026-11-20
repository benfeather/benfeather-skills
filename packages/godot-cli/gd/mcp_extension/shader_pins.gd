@tool
extends RefCounted
## Keeps a resave of a .tres to the shader parameters its ShaderMaterials held. Godot pins each
## uniform's default in a ShaderMaterial's parameters as soon as its property list is read, which
## every save does (ShaderMaterial::_get_property_list), so a resave writes every default and the
## material stops following later changes to its shader's defaults.

## The prefix of a ShaderMaterial's parameter lines in a .tres.
const PARAMETER := "shader_parameter/"
## The header of a .tres's own resource.
const MAIN := "[resource]"


## {"text": [param after] without the parameter lines a section held in [param before] lacked,
## except the [param kept] keys of the file's own resource; "dropped": the keys dropped}. A section
## [param before] lacks keeps all of its lines.
static func strip(before: String, after: String, kept: PackedStringArray) -> Dictionary:
	var held := _held(before)
	var lines := PackedStringArray()
	var dropped := PackedStringArray()
	var section := ""
	for line in after.split("\n"):
		if line.begins_with("["):
			section = line
		elif line.begins_with(PARAMETER) and held.has(section):
			var key := line.get_slice(" = ", 0)
			var set_here := section == MAIN and key in kept
			if not (key in held[section] or set_here):
				dropped.append(key)
				continue
		lines.append(line)
	return {"text": "\n".join(lines), "dropped": dropped}


## Each section header of a .tres text, with the parameter keys it holds.
static func _held(text: String) -> Dictionary:
	var held := {}
	var section := ""
	for line in text.split("\n"):
		if line.begins_with("["):
			section = line
			held[section] = PackedStringArray()
		elif line.begins_with(PARAMETER) and held.has(section):
			# A PackedStringArray is a value: appending to the one read would change a copy.
			var keys: PackedStringArray = held[section]
			keys.append(line.get_slice(" = ", 0))
			held[section] = keys
	return held
