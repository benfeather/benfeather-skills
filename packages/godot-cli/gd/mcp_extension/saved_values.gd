@tool
extends RefCounted
## Compares values as a resource file saves them: an external resource by its file, an embedded one
## by its class and saved properties, and a null Object as null.


## Whether [param saved] is the value [param asked] as a file saves it.
static func same(asked: Variant, saved: Variant) -> bool:
	if asked == null or saved == null:
		return asked == null and saved == null
	if typeof(asked) != typeof(saved):
		return false
	if asked is Resource and saved is Resource:
		return _same_resource(asked, saved)
	if asked is Array:
		return _same_items(asked, saved)
	return asked == saved or var_to_str(asked) == var_to_str(saved)


## The first saved property whose value differs between [param one] and [param other], or "".
static func first_difference(one: Object, other: Object) -> String:
	for entry: Dictionary in one.get_property_list():
		var name := str(entry["name"])
		if (
			int(entry["usage"]) & PROPERTY_USAGE_STORAGE
			and not same(one.get(name), other.get(name))
		):
			return name
	return ""


## A value as a message shows it.
static func shown(value: Variant) -> String:
	if value == null:
		return "nothing"
	if value is Resource:
		return "%s(%s)" % [value.get_class(), value.resource_path]
	return var_to_str(value)


static func _same_resource(asked: Resource, saved: Resource) -> bool:
	if asked.get_class() != saved.get_class() or asked.get_script() != saved.get_script():
		return false
	if _external(asked) or _external(saved):
		return asked.resource_path == saved.resource_path
	return first_difference(asked, saved).is_empty()


static func _same_items(asked: Array, saved: Array) -> bool:
	if asked.size() != saved.size():
		return false
	for index in asked.size():
		if not same(asked[index], saved[index]):
			return false
	return true


## Whether a resource is a file of its own rather than embedded in another's.
static func _external(resource: Resource) -> bool:
	return not resource.resource_path.is_empty() and not "::" in resource.resource_path
