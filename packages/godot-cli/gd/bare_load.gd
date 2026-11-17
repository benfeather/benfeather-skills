extends SceneTree
## Loads each script given after `--` as a bare `-s` test's run does, before the autoloads are
## registered, printing `Loading <path>` before each, so the compile errors that follow belong to
## it, then `Fails bare: <path>` for each that can't be instanced. A `-s` test compiles everything
## it names before the autoloads exist, so a class it reaches that names an autoload (Lobby) or a
## class leading to one (Run, PitStop) fails it with `Identifier not found: Lobby`, which
## `tools/dev check types`, registering the autoloads, passes. Each script loads deep, ignoring the
## cache, as a plain load() compiles the scripts it names only as far as their interfaces and
## misses those errors. `tools/dev check bare-load` runs it and reads its output, as the gate's
## bare_load step does.
##
##   tools/dev check bare-load [res://tests/scenarios/scenario.gd...]


func _init() -> void:
	var failed := 0
	for path: String in OS.get_cmdline_user_args():
		print("Loading ", path)
		var script := ResourceLoader.load(path, "", ResourceLoader.CACHE_MODE_IGNORE_DEEP) as Script
		if script == null or not script.can_instantiate():
			print("Fails bare: ", path)
			failed += 1
	print("%d scripts loaded bare." % OS.get_cmdline_user_args().size())
	quit(1 if failed > 0 else 0)
