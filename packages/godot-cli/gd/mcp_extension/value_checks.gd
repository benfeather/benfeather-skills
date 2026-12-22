@tool
extends RefCounted
## What a fitted value must also be: one of the classes a resource hint lists, a script's own
## class, or one of an enum's values.


## Why the object is none of the classes a resource hint lists, comma-separated, or extends no
## [param script] when one is given, or "". An empty list holds it to nothing.
static func kind_problem(value: Object, listed: String, script: Variant = null) -> String:
	if script is Script:
		if _extends(value, script):
			return ""
		listed = (script as Script).resource_path
	elif listed.is_empty():
		return ""
	for name: String in listed.split(",", false):
		if value.is_class(name) or _scripted_as(value, name):
			return ""
	var path := str(value.get("resource_path")) if value is Resource else ""
	var shown := "%s(%s)" % [value.get_class(), path]
	return "%s isn't %s" % [shown, with_article(listed.replace(",", " or "))]


## Whether the object's script is [param script] or extends it.
static func _extends(value: Object, script: Script) -> bool:
	var own: Script = value.get_script()
	while own != null:
		if own == script:
			return true
		own = own.get_base_script()
	return false


## Whether the object's script, or one it extends, is the global class named.
static func _scripted_as(value: Object, name: String) -> bool:
	var script: Script = value.get_script()
	while script != null:
		if script.get_global_name() == name:
			return true
		script = script.get_base_script()
	return false


## Why the integer isn't one of the values an enum hint ("CALM:0,WILD:4" or "A,B") lists, or "".
static func enum_problem(value: int, listed: String) -> String:
	var allowed: Array[int] = []
	var next := 0
	for option: String in listed.split(",", false):
		var named := option.split(":")
		if named.size() > 1:
			next = int(named[1])
		allowed.append(next)
		next += 1
	return "" if value in allowed else "%d isn't one of the enum's values %s" % [value, allowed]


## The noun after "a" or "an", as its first letter takes.
static func with_article(noun: String) -> String:
	return ("an %s" if noun.left(1).to_lower() in ["a", "e", "i", "o", "u"] else "a %s") % noun
