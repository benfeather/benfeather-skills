@tool
extends RefCounted
## Sets a resource's script and keeps its stored properties. Object.set_script frees the old script
## instance with every value it held, so a resource saved after it keeps none of them (#302): this
## carries each stored property across that the new script also holds, and names those it can't.

const GodotDevSavedValues := preload("saved_values.gd")

## The resource's own property that holds its script.
const SCRIPT := "script"


## Whether setting [param script] on [param resource] replaces its script, which drops its values.
static func changes(resource: Object, script: Variant) -> bool:
	return resource.get_script() != script


## A blank object of [param resource]'s class running [param script], whose property list declares
## what the resource will hold once the script is set, so values can be fitted to it first.
static func probe(resource: Object, script: Variant) -> Object:
	var blank: Object = ClassDB.instantiate(resource.get_class())
	blank.set_script(script)
	return blank


## Sets [param script] on [param resource] and restores each stored property but those [param asked]
## sets. Returns each stored property the new script doesn't hold that the old one held off its
## default, whose value is lost.
static func swap(resource: Object, script: Variant, asked: Dictionary) -> PackedStringArray:
	var old: Script = resource.get_script()
	var stored := _stored(resource)
	resource.set_script(script)
	var lost := PackedStringArray()
	for name: String in stored:
		if name == SCRIPT or asked.has(name):
			continue
		resource.set(name, stored[name])
		if GodotDevSavedValues.same(stored[name], resource.get(name)):
			continue
		if (
			old == null
			or not GodotDevSavedValues.same(stored[name], old.get_property_default_value(name))
		):
			lost.append(name)
	return lost


## Each property [param resource] saves, with its value.
static func _stored(resource: Object) -> Dictionary[String, Variant]:
	var values: Dictionary[String, Variant] = {}
	for entry: Dictionary in resource.get_property_list():
		if int(entry["usage"]) & PROPERTY_USAGE_STORAGE:
			values[str(entry["name"])] = resource.get(str(entry["name"]))
	return values
