extends SceneTree
## engine run's `-s` runner. Godot loads a `-s` script before it registers the autoloads' names for
## scripts to compile against (Main::start loads it, then the autoloads), so a script reaching a
## class that names one, as FigureGripHook reaches Lobby, logs `Identifier not found: Lobby` and
## `Compilation failed`. engine run gives Godot this script, which names nothing, and the one asked
## for in GODOT_DEV_SCRIPT: once the autoloads are up, it loads that script and becomes it, then
## calls its _initialize(), a frame after Godot would have.


func _initialize() -> void:
	var path := OS.get_environment("GODOT_DEV_SCRIPT")
	var script := load(path) as Script
	if script == null or not script.can_instantiate():
		printerr("Can't load the -s script %s." % path)
		quit(1)
		return
	# From the message queue: a script replaced while its own function runs frees it mid-call.
	set_script.call_deferred(script)
	var methods := script.get_script_method_list()
	if methods.any(func(method: Dictionary) -> bool: return method.name == "_initialize"):
		call_deferred(&"_initialize")
