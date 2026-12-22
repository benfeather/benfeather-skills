@tool
extends RefCounted
## Fits a JSON value to the Variant type a property or shader uniform declares, or says why it
## can't. The toolkit's resource_write hands set() a Godot literal string ("Color(1, 0, 0, 1)") or an
## untagged {r, g, b, a} as it came: a typed property refuses it, and a ShaderMaterial caches it,
## then saves the uniform's default in its place.

const GodotCliToolkitReaders := preload("toolkit_readers.gd")
const GodotCliLiteralRead := preload("literal_read.gd")
const GodotCliValueChecks := preload("value_checks.gd")

## The usage of an inspector header, which names no property.
const HEADERS := PROPERTY_USAGE_CATEGORY | PROPERTY_USAGE_GROUP | PROPERTY_USAGE_SUBGROUP
## The toolkit's wrapper types that make a new resource of a class when they name no path.
const NEW_RESOURCE: Array[String] = ["Resource", "ResourceRef", "NewResource"]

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


## {"value", "error", "warning"}: [param raw] fitted to [param target]'s property [param key]: to
## the type, class and enum values it declares, a typed array element by element and a typed
## dictionary key by key, then by the toolkit's fitter, which types the array.
static func fit_property(
	target: Object, key: String, raw: Variant, readers: GodotCliToolkitReaders
) -> Dictionary:
	var entry := declared(target.get_property_list(), key)
	if entry.is_empty():
		# A compound key ("sources/0") reaches a slot set() handles but the property list may omit.
		if "/" in key:
			return fit(raw, TYPE_NIL, readers)
		return _refused("%s has no property %s" % [target.get_class(), key])
	var current: Variant = target.get(key)
	var fitted: Dictionary
	if raw is Array and current is Array and (current as Array).is_typed():
		fitted = _typed(raw, current, readers)
	elif raw is Dictionary and current is Dictionary and (current as Dictionary).is_typed():
		fitted = _typed_dictionary(raw, current, readers)
	else:
		fitted = fit_entry(raw, entry, readers)
	if not str(fitted["error"]).is_empty():
		return fitted
	return readers.fit_declared.call(target, key, fitted["value"])


## {"value", "error"}: [param raw] fitted to a property list entry's type, then held to the
## classes a resource hint names and the values an enum hint lists.
static func fit_entry(
	raw: Variant, entry: Dictionary, readers: GodotCliToolkitReaders
) -> Dictionary:
	var fitted := fit(raw, int(entry["type"]), readers)
	if not str(fitted["error"]).is_empty():
		return fitted
	var hint := int(entry.get("hint", PROPERTY_HINT_NONE))
	var listed := str(entry.get("hint_string", ""))
	var value: Variant = fitted["value"]
	var problem := ""
	if hint == PROPERTY_HINT_RESOURCE_TYPE and value is Object:
		problem = GodotCliValueChecks.kind_problem(value, listed, entry.get("script"))
	elif hint == PROPERTY_HINT_ENUM and value is int:
		problem = GodotCliValueChecks.enum_problem(value, listed)
	return fitted if problem.is_empty() else _refused(problem)


## The list's entry for the name that isn't an inspector header, or {}.
static func declared(list: Array, name: String) -> Dictionary:
	for entry: Dictionary in list:
		if entry["name"] == name and (int(entry.get("usage", 0)) & HEADERS) == 0:
			return entry
	return {}


## {"value": the value as [param type], "error": ""}, or an error saying why it can't be one.
## TYPE_NIL takes any value. [param readers] turn the toolkit's tagged wrappers and arrays into
## values, refusing a Resource path that doesn't load; a packed array fits element by element.
static func fit(raw: Variant, type: int, readers: GodotCliToolkitReaders) -> Dictionary:
	if raw is Array and ELEMENTS.has(type):
		return _packed(raw, type, readers)
	var read := _read(raw, type, readers)
	if not str(read["error"]).is_empty():
		return read
	var fitted := GodotCliLiteralRead.as_type(read["value"], type)
	if fitted.size() == 1:
		return {"value": fitted[0], "error": ""}
	return _refused(
		"%s isn't %s" % [JSON.stringify(raw), GodotCliValueChecks.with_article(type_string(type))]
	)


## {"value", "error"}: each element fitted to the typed array's element type and class.
static func _typed(raw: Array, current: Array, readers: GodotCliToolkitReaders) -> Dictionary:
	var element := _slot(
		current.get_typed_builtin(), current.get_typed_class_name(), current.get_typed_script()
	)
	var elements: Array = []
	for index: int in raw.size():
		var fitted := fit_entry(raw[index], element, readers)
		if not str(fitted["error"]).is_empty():
			return _refused("element %d: %s" % [index, fitted["error"]])
		elements.append(fitted["value"])
	return {"value": elements, "error": ""}


## {"value", "error"}: a dictionary typed as [param current] is, each key and value fitted to its
## declared type and class. A JSON key is always text, so "3" fits an int key as a literal does.
static func _typed_dictionary(
	raw: Dictionary, current: Dictionary, readers: GodotCliToolkitReaders
) -> Dictionary:
	var key_slot := _slot(
		current.get_typed_key_builtin(),
		current.get_typed_key_class_name(),
		current.get_typed_key_script()
	)
	var value_slot := _slot(
		current.get_typed_value_builtin(),
		current.get_typed_value_class_name(),
		current.get_typed_value_script()
	)
	var typed := Dictionary(
		{},
		current.get_typed_key_builtin(),
		current.get_typed_key_class_name(),
		current.get_typed_key_script(),
		current.get_typed_value_builtin(),
		current.get_typed_value_class_name(),
		current.get_typed_value_script()
	)
	for key: Variant in raw:
		var fitted_key := fit_entry(key, key_slot, readers)
		if not str(fitted_key["error"]).is_empty():
			return _refused("key %s: %s" % [JSON.stringify(key), fitted_key["error"]])
		var fitted := fit_entry(raw[key], value_slot, readers)
		if not str(fitted["error"]).is_empty():
			return _refused("key %s: %s" % [JSON.stringify(key), fitted["error"]])
		typed[fitted_key["value"]] = fitted["value"]
	return {"value": typed, "error": ""}


## The property list entry a typed collection's element, key or value slot declares.
static func _slot(builtin: int, named_class: StringName, script: Variant) -> Dictionary:
	var slot := {"type": builtin, "hint": PROPERTY_HINT_NONE}
	if builtin != TYPE_OBJECT:
		return slot
	slot["hint"] = PROPERTY_HINT_RESOURCE_TYPE
	slot["hint_string"] = named_class if script == null else (script as Script).get_global_name()
	# A script with no class_name (a preloaded const) is known by itself, not by a name.
	if script != null and (script as Script).get_global_name().is_empty():
		slot["script"] = script
	return slot


## {"value", "error"}: the value a dictionary, array or text reads as before it is fitted.
static func _read(raw: Variant, type: int, readers: GodotCliToolkitReaders) -> Dictionary:
	if (
		raw is Dictionary
		and not (raw as Dictionary).has("type")
		and GodotCliLiteralRead.COMPONENTS.has(type)
	):
		return {"value": GodotCliLiteralRead.from_components(raw, type), "error": ""}
	if raw is Dictionary or raw is Array:
		return _coerced(raw, readers)
	if raw is String and not type in TEXT_TYPES:
		return {"value": GodotCliLiteralRead.from_text(raw, type), "error": ""}
	return {"value": raw, "error": ""}


## {"value", "error"}: what the toolkit reads a wrapper or array as, or why it reads as nothing.
static func _coerced(raw: Variant, readers: GodotCliToolkitReaders) -> Dictionary:
	if raw is Array or (raw is Dictionary and not (raw as Dictionary).has("type")):
		return _each(raw, readers)
	var missing := str(readers.missing_resource.call(raw))
	if not missing.is_empty():
		return _refused("the resource at %s doesn't load" % missing)
	var inline := _inline_properties(raw)
	var bare: Variant = raw
	if not inline.is_empty():
		# The toolkit would set() each property as it came, which logs an error for a misfit; each
		# is fitted and set below instead.
		bare = (raw as Dictionary).duplicate()
		bare.erase("properties")
	var value: Variant = readers.coerce.call(bare)
	if value is Dictionary and (value as Dictionary).has("_coerce_error"):
		return _refused(str(value["_coerce_error"]))
	if value == null:
		return _refused("%s reads as nothing" % JSON.stringify(raw))
	if not inline.is_empty() and value is Object:
		return _filled(value, inline, readers)
	return {"value": value, "error": ""}


## {"value", "error"}: an untagged array or dictionary read element by element, so an inline
## resource inside one is fitted as it is at the top.
static func _each(raw: Variant, readers: GodotCliToolkitReaders) -> Dictionary:
	var held: Variant = {}
	if raw is Array:
		held = []
	var keys: Array = range((raw as Array).size()) if raw is Array else (raw as Dictionary).keys()
	for key: Variant in keys:
		var item: Variant = raw[key]
		var read := {"value": null, "error": ""} if item == null else _coerced(item, readers)
		if not str(read["error"]).is_empty():
			var where := "element %d" % key if raw is Array else "key %s" % JSON.stringify(key)
			return _refused("%s: %s" % [where, read["error"]])
		if raw is Array:
			held.append(read["value"])
		else:
			held[key] = read["value"]
	return {"value": held, "error": ""}


## The properties a wrapper that makes a new resource gives it, or {}.
static func _inline_properties(raw: Variant) -> Dictionary:
	if not raw is Dictionary or not str(raw.get("type", "")) in NEW_RESOURCE:
		return {}
	var properties: Variant = raw.get("properties")
	if str(raw.get("path", "")).is_empty() and properties is Dictionary:
		return properties
	return {}


## {"value", "error"}: the new resource with each property fitted to its own declared type and set.
static func _filled(
	resource: Object, properties: Dictionary, readers: GodotCliToolkitReaders
) -> Dictionary:
	for key: Variant in properties:
		var fitted := fit_property(resource, str(key), properties[key], readers)
		if not str(fitted["error"]).is_empty():
			return _refused("%s.%s: %s" % [resource.get_class(), key, fitted["error"]])
		resource.set(str(key), fitted["value"])
	return {"value": resource, "error": ""}


## {"value", "error"}: the array as the packed type, each element fitted to its element type.
static func _packed(raw: Array, type: int, readers: GodotCliToolkitReaders) -> Dictionary:
	var elements: Array = []
	for index: int in raw.size():
		var element := fit(raw[index], ELEMENTS[type], readers)
		var problem := str(element["error"])
		if problem.is_empty():
			problem = _out_of_range(element["value"], type)
		if not problem.is_empty():
			var whole := (
				"%s isn't %s"
				% [JSON.stringify(raw), GodotCliValueChecks.with_article(type_string(type))]
			)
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


static func _refused(problem: String) -> Dictionary:
	return {"value": null, "error": problem}
