@tool
extends RefCounted
## Fits a JSON value to the Variant type a property or shader uniform declares, or says why it
## can't. The toolkit's resource_write hands set() a Godot literal string ("Color(1, 0, 0, 1)") or an
## untagged {r, g, b, a} as it came: a typed property refuses it, and a ShaderMaterial caches it,
## then saves the uniform's default in its place.

const ToolkitReaders := preload("toolkit_readers.gd")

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
## The types a string stays as.
const TEXT_TYPES: Array[int] = [
	TYPE_NIL, TYPE_STRING, TYPE_STRING_NAME, TYPE_NODE_PATH, TYPE_OBJECT
]
## Each packed array type's element type.
const ELEMENTS: Dictionary[int, int] = {
	TYPE_PACKED_BYTE_ARRAY: TYPE_INT,
	TYPE_PACKED_INT32_ARRAY: TYPE_INT,
	TYPE_PACKED_INT64_ARRAY: TYPE_INT,
	TYPE_PACKED_FLOAT32_ARRAY: TYPE_FLOAT,
	TYPE_PACKED_FLOAT64_ARRAY: TYPE_FLOAT,
	TYPE_PACKED_STRING_ARRAY: TYPE_STRING,
	TYPE_PACKED_VECTOR2_ARRAY: TYPE_VECTOR2,
	TYPE_PACKED_VECTOR3_ARRAY: TYPE_VECTOR3,
	TYPE_PACKED_COLOR_ARRAY: TYPE_COLOR,
	TYPE_PACKED_VECTOR4_ARRAY: TYPE_VECTOR4,
}
## The integers each narrow packed integer type holds, as (lowest, highest).
const INT_RANGES: Dictionary[int, Vector2i] = {
	TYPE_PACKED_BYTE_ARRAY: Vector2i(0, 255),
	TYPE_PACKED_INT32_ARRAY: Vector2i(-2147483648, 2147483647),
}
## What a Color string that names no colour turns into, so a miss can be told from a colour.
const NO_COLOUR := Color(-1, -1, -1, -1)


## {"value": the value as [param type], "error": ""}, or an error saying why it can't be one.
## TYPE_NIL takes any value. [param readers] turn the toolkit's tagged wrappers and arrays into
## values, refusing a Resource path that doesn't load; a packed array fits element by element.
static func fit(raw: Variant, type: int, readers: ToolkitReaders) -> Dictionary:
	if raw is Array and ELEMENTS.has(type):
		return _packed(raw, type, readers)
	var read := _read(raw, type, readers)
	if not str(read["error"]).is_empty():
		return read
	var fitted := _as_type(read["value"], type)
	if fitted.size() == 1:
		return {"value": fitted[0], "error": ""}
	return {"value": null, "error": "%s isn't a %s" % [JSON.stringify(raw), type_string(type)]}


## {"value", "error"}: the value a dictionary, array or text reads as before it is fitted.
static func _read(raw: Variant, type: int, readers: ToolkitReaders) -> Dictionary:
	if raw is Dictionary and not (raw as Dictionary).has("type") and COMPONENTS.has(type):
		return {"value": _from_components(raw, type), "error": ""}
	if raw is Dictionary or raw is Array:
		return _coerced(raw, readers)
	if raw is String and not type in TEXT_TYPES:
		return {"value": _from_text(raw, type), "error": ""}
	return {"value": raw, "error": ""}


## {"value", "error"}: what the toolkit reads a wrapper or array as, or why it reads as nothing.
static func _coerced(raw: Variant, readers: ToolkitReaders) -> Dictionary:
	var missing := str(readers.missing_resource.call(raw))
	if not missing.is_empty():
		return {"value": null, "error": "the resource at %s doesn't load" % missing}
	var value: Variant = readers.coerce.call(raw)
	if value is Dictionary and (value as Dictionary).has("_coerce_error"):
		return {"value": null, "error": str(value["_coerce_error"])}
	if value == null:
		return {"value": null, "error": "%s reads as nothing" % JSON.stringify(raw)}
	return {"value": value, "error": ""}


## {"value", "error"}: the array as the packed type, each element fitted to its element type.
static func _packed(raw: Array, type: int, readers: ToolkitReaders) -> Dictionary:
	var elements: Array = []
	for index in raw.size():
		var element := fit(raw[index], ELEMENTS[type], readers)
		var problem := str(element["error"])
		if problem.is_empty():
			problem = _out_of_range(element["value"], type)
		if not problem.is_empty():
			var whole := "%s isn't a %s" % [JSON.stringify(raw), type_string(type)]
			return {"value": null, "error": "%s: element %d: %s" % [whole, index, problem]}
		elements.append(element["value"])
	# Each element is already the element type, so the conversion loses nothing.
	return {"value": type_convert(elements, type), "error": ""}


## Why an integer doesn't fit the packed type's range, or "".
static func _out_of_range(value: Variant, type: int) -> String:
	if not INT_RANGES.has(type):
		return ""
	var bounds: Vector2i = INT_RANGES[type]
	var number: int = value
	if number < bounds.x or number > bounds.y:
		return "%d is outside %d to %d" % [number, bounds.x, bounds.y]
	return ""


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
	return []
