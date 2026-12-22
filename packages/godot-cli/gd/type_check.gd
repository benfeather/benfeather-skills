extends SceneTree
## Compiles every script named after `--` and exits non-zero if any fails.
## godot-cli check types runs it with an override.cfg that turns warnings into errors.
##
## `godot --check-only` can't do this job: it compiles before the project's autoloads are
## registered, so it rejects every script that names one.
##
## It also fails a typed const whose elements don't hold its element type, such as `const ROWS:
## Array[PackedStringArray] = [["a", "b"]]`, whose rows stay plain Arrays in Godot 4.6 and 4.7 and
## misbehave or crash when read as their type (godotengine/godot#88753; CODING_STANDARDS.md >
## Constants). A test that feeds such a const to code on purpose names it MISTYPED_..., which the
## check skips.


func _initialize() -> void:
	var failed: PackedStringArray = []
	# This script compiled in order to run, and loading it again would wait on itself.
	var own_path := (get_script() as Script).resource_path
	for path: String in OS.get_cmdline_user_args():
		if path == own_path:
			continue
		# A script that fails to compile still loads, but it can't be instantiated.
		var resource := ResourceLoader.load(path, "Script", ResourceLoader.CACHE_MODE_IGNORE)
		var script := resource as Script
		if script == null or not (script.can_instantiate() or script.is_abstract()):
			failed.append(path)
			continue
		var mistyped := _mistyped_constants(script, "")
		var advice := (
			"Mistyped const: %s: %s holds elements that aren't its element type; name each as a "
			+ "const of its own, or build it in a function"
		)
		for name: String in mistyped:
			printerr(advice % [path, name])
		if not mistyped.is_empty():
			failed.append(path)
	for path: String in failed:
		printerr("Failed to compile: ", path)
	quit(1 if failed.size() > 0 else 0)


## The names of the script's constants, its inner classes' included, whose typed Array or
## Dictionary holds an element of another built-in type than it's typed with.
func _mistyped_constants(script: Script, prefix: String) -> PackedStringArray:
	var names: PackedStringArray = []
	var constants := script.get_script_constant_map()
	for name: String in constants:
		var value: Variant = constants[name]
		if name.begins_with("MISTYPED_"):
			continue
		if value is Script and (value as Script).resource_path.is_empty():
			names.append_array(_mistyped_constants(value as Script, prefix + name + "."))
		elif value is Array and not _holds_its_type(value as Array):
			names.append(prefix + name)
		elif value is Dictionary and not _dictionary_holds_its_types(value as Dictionary):
			names.append(prefix + name)
	return names


## Whether each element of a typed Array has the built-in type it's typed with.
func _holds_its_type(array: Array) -> bool:
	var type := array.get_typed_builtin()
	if type == TYPE_NIL or type == TYPE_OBJECT:
		return true
	for element: Variant in array:
		if typeof(element) != type:
			return false
	return true


## Whether each key and value of a typed Dictionary has the built-in type it's typed with.
func _dictionary_holds_its_types(dictionary: Dictionary) -> bool:
	var key_type := dictionary.get_typed_key_builtin()
	var value_type := dictionary.get_typed_value_builtin()
	for key: Variant in dictionary:
		if key_type not in [TYPE_NIL, TYPE_OBJECT] and typeof(key) != key_type:
			return false
		if value_type not in [TYPE_NIL, TYPE_OBJECT] and typeof(dictionary[key]) != value_type:
			return false
	return true
