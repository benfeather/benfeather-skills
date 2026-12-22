@tool
extends RefCounted
## godot_cli_editor.set_property's check: each value node_set_property is given, single or batch,
## for a property holding a struct type (Vector3, Color and the like), before the toolkit's own
## node.set_property sets any. The toolkit sets a value first and reads it back after: one its check
## then calls dropped has already stored a zero on a sub-resource path ("shape:size"), which it
## leaves in place. So a Godot literal string ("Vector3(1, 2, 3)") goes on in the toolkit's tagged
## form, and a value its check would drop is refused, with that check's message, before any set.

const GodotCliLiteralRead := preload("literal_read.gd")

## The types a string or a number can't be stored in: set() stores a zero, or keeps the old value.
const STRUCTS: Array[int] = [
	TYPE_VECTOR2,
	TYPE_VECTOR2I,
	TYPE_RECT2,
	TYPE_RECT2I,
	TYPE_VECTOR3,
	TYPE_VECTOR3I,
	TYPE_TRANSFORM2D,
	TYPE_VECTOR4,
	TYPE_VECTOR4I,
	TYPE_PLANE,
	TYPE_QUATERNION,
	TYPE_AABB,
	TYPE_BASIS,
	TYPE_TRANSFORM3D,
	TYPE_PROJECTION,
	TYPE_COLOR,
]


## The toolkit's readers the check reads values and judges them through, as callables so the tests
## can stand in for the editor.
class GodotCliSetReaders:
	## Reads a tagged value, as Coerce.coerce_value: (raw) -> Variant.
	var coerce: Callable
	## Writes a value in tagged form, as Coerce.serialize_value: (value) -> Variant.
	var serialize: Callable
	## Judges a set as the toolkit's own does, as PropertySetCheck.describe_set_drop:
	## (before, after, value, path) -> {"status", "error"}.
	var judge: Callable
	## Reads a node path as node_set_property does: (path: String) -> String.
	var normalise: Callable

	func _init(
		coerce_value: Callable, serialize_value: Callable, describe: Callable, path: Callable
	) -> void:
		coerce = coerce_value
		serialize = serialize_value
		judge = describe
		normalise = path


## {"params": [param params], each struct literal made the tagged form}, or {"error": why one is
## refused}. [param root] is the edited scene's; an entry this can't resolve goes on unchanged, for
## the toolkit to answer.
static func checked(root: Node, params: Dictionary, toolkit: GodotCliSetReaders) -> Dictionary:
	var batch: Variant = params.get("batch")
	if not batch is Array or (batch as Array).is_empty():
		var single := _entry(root, params, toolkit)
		return {"error": single["error"]} if single.has("error") else {"params": single["entry"]}
	var entries: Array = []
	for index: int in (batch as Array).size():
		var one := _entry(root, batch[index], toolkit)
		if one.has("error"):
			var entry: Dictionary = batch[index]
			var said := [index, entry.get("node_path"), entry.get("property"), one["error"]]
			return {"error": "batch entry %d (%s %s): %s Nothing was set." % said}
		entries.append(one["entry"])
	var given := params.duplicate()
	given["batch"] = entries
	return {"params": given}


## {"entry": the entry, its value in tagged form when it was a literal}, or {"error"}.
static func _entry(root: Node, entry: Variant, toolkit: GodotCliSetReaders) -> Dictionary:
	if not entry is Dictionary or not (entry as Dictionary).has("value") or root == null:
		return {"entry": entry}
	var property := str(entry.get("property", ""))
	var path := str(toolkit.normalise.call(str(entry.get("node_path", ""))))
	var node := root.get_node_or_null(NodePath(path)) if not path.is_empty() else null
	var before: Variant = held(node, property) if node != null else null
	if not typeof(before) in STRUCTS:
		return {"entry": entry}
	var raw: Variant = entry["value"]
	var value: Variant = (
		GodotCliLiteralRead.from_text(raw, typeof(before))
		if raw is String
		else toolkit.coerce.call(raw)
	)
	if value is Dictionary and (value as Dictionary).has("_coerce_error"):
		return {"entry": entry}
	var outcome: Dictionary = toolkit.judge.call(before, before, value, property)
	if outcome.get("status") == "dropped":
		return {"error": str(outcome["error"])}
	if not raw is String:
		return {"entry": entry}
	var tagged: Variant = toolkit.serialize.call(value)
	var back: Variant = toolkit.coerce.call(tagged)
	if typeof(back) != typeof(value) or back != value:
		# The toolkit has no tagged form for this type (a Quaternion), so it would set the text.
		return {"error": str(toolkit.judge.call(before, before, raw, property)["error"])}
	var given: Dictionary = (entry as Dictionary).duplicate()
	given["value"] = tagged
	return {"entry": given}


## What [param node]'s [param property] holds, read as node_set_property reads it: a single-colon
## path ("shape:size") as the node's own override first, then down the sub-resources, or null.
static func held(node: Node, property: String) -> Variant:
	if not ":" in property:
		return node.get(property)
	var parts := property.split(":")
	if parts.size() == 2:
		var override: Variant = node.get("/".join(parts))
		if override != null:
			return override
	var target: Variant = node
	for part: String in parts.slice(0, -1):
		target = (target as Object).get(part)
		if not target is Object:
			return null
	return (target as Object).get(parts[-1])
