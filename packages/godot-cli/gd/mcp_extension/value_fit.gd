@tool
extends RefCounted
## Fits a JSON value to the Variant type a property or shader uniform declares, or says why it
## can't. The toolkit's resource_write hands set() a Godot literal string ("Color(1, 0, 0, 1)") or an
## untagged {r, g, b, a} as it came: a typed property refuses it, and a ShaderMaterial caches it,
## then saves the uniform's default in its place.

## The components an untagged dictionary gives for each type, in constructor order.
const COMPONENTS := {
	TYPE_VECTOR2: ["x", "y"],
	TYPE_VECTOR2I: ["x", "y"],
	TYPE_VECTOR3: ["x", "y", "z"],
	TYPE_VECTOR3I: ["x", "y", "z"],
	TYPE_VECTOR4: ["x", "y", "z", "w"],
	TYPE_VECTOR4I: ["x", "y", "z", "w"],
	TYPE_QUATERNION: ["x", "y", "z", "w"],
	TYPE_COLOR: ["r", "g", "b", "a"],
}
## The types a string stays as.
const TEXT_TYPES := [TYPE_NIL, TYPE_STRING, TYPE_STRING_NAME, TYPE_NODE_PATH, TYPE_OBJECT]
## What a Color string that names no colour turns into, so a miss can be told from a colour.
const NO_COLOUR := Color(-1, -1, -1, -1)


## {"value": the value as [param type], "error": ""}, or an error saying why it can't be one.
## TYPE_NIL takes any value. [param coerce] turns the toolkit's tagged wrappers ({"type": "Color",
## ...}, {"type": "Resource", "path": ...}) and arrays into values, as resource_write does.
static func fit(raw: Variant, type: int, coerce: Callable) -> Dictionary:
	var value: Variant = raw
	if raw is Dictionary and not (raw as Dictionary).has("type") and COMPONENTS.has(type):
		value = _from_components(raw, type)
	elif raw is Dictionary or raw is Array:
		value = coerce.call(raw)
	elif raw is String and not type in TEXT_TYPES:
		value = _from_text(raw, type)
	var fitted := _as_type(value, type)
	if fitted.size() == 1:
		return {"value": fitted[0], "error": ""}
	return {"value": null, "error": "%s isn't a %s" % [JSON.stringify(raw), type_string(type)]}


## The value an untagged dictionary of components builds, or the dictionary when one is missing.
static func _from_components(raw: Dictionary, type: int) -> Variant:
	var given := raw.duplicate()
	if type == TYPE_COLOR and not given.has("a"):
		given["a"] = 1.0
	var parts: Array[String] = []
	for component: String in COMPONENTS[type]:
		var part: Variant = given.get(component)
		if not (part is float or part is int):
			return raw
		parts.append(var_to_str(float(part)))
	# str_to_var builds the integer vectors from whole components and refuses the rest.
	return str_to_var("%s(%s)" % [type_string(type), ", ".join(parts)])


## The value a Godot literal ("Vector3(1, 2, 3)") or a colour name or code reads as, or the text.
static func _from_text(text: String, type: int) -> Variant:
	var read: Variant = str_to_var(text)
	if typeof(read) == type or (type == TYPE_FLOAT and read is int):
		return read
	if type == TYPE_COLOR and Color.from_string(text, NO_COLOUR) != NO_COLOUR:
		return Color.from_string(text, NO_COLOUR)
	return text


## [the value as the type] when it is one or converts to it without loss, else [].
static func _as_type(value: Variant, type: int) -> Array:
	var given := typeof(value)
	if type == TYPE_NIL or given == type:
		return [value]
	if type == TYPE_OBJECT:
		return [value] if value == null or value is Object else []
	if type == TYPE_INT and value is float and value == roundf(value):
		return [int(value)]
	if type == TYPE_FLOAT and value is int:
		return [float(value)]
	var text := given in [TYPE_STRING, TYPE_STRING_NAME]
	if text and type in [TYPE_STRING, TYPE_STRING_NAME, TYPE_NODE_PATH]:
		return [type_convert(value, type)]
	if value is Array and type >= TYPE_PACKED_BYTE_ARRAY:
		var packed: Variant = type_convert(value, type)
		if packed.size() == (value as Array).size():
			return [packed]
	return []
