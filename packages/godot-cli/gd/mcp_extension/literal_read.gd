@tool
extends RefCounted
## Reads a JSON value as one Variant type: an untagged dictionary of components, a Godot literal
## ("Vector3(1, 2, 3)") or a colour name, and a number or text converted without loss.

## The components an untagged dictionary gives for each type, in constructor order.
const COMPONENTS: Dictionary[int, Array] = {
	TYPE_VECTOR2: ["x", "y"],
	TYPE_VECTOR2I: ["x", "y"],
	TYPE_VECTOR3: ["x", "y", "z"],
	TYPE_VECTOR3I: ["x", "y", "z"],
	TYPE_VECTOR4: ["x", "y", "z", "w"],
	TYPE_VECTOR4I: ["x", "y", "z", "w"],
	TYPE_QUATERNION: ["x", "y", "z", "w"],
	TYPE_COLOR: ["r", "g", "b", "a"],
}
## What a Color string that names no colour turns into, so a miss can be told from a colour.
const NO_COLOUR := Color(-1, -1, -1, -1)


## The value an untagged dictionary of components builds, or the dictionary when one is missing.
static func from_components(raw: Dictionary, type: int) -> Variant:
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
static func from_text(text: String, type: int) -> Variant:
	var read: Variant = str_to_var(text)
	if typeof(read) == type or (type == TYPE_FLOAT and read is int):
		return read
	if type == TYPE_COLOR and Color.from_string(text, NO_COLOUR) != NO_COLOUR:
		return Color.from_string(text, NO_COLOUR)
	return text


## [the value as the type] when it is one or converts to it without loss, else [].
static func as_type(value: Variant, type: int) -> Array:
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
	return []
