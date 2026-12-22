extends SceneTree
## godot-cli's runner for `scene inspect`: loads the PackedScene named in the job file at
## $GODOT_CLI_JOB and writes its SceneState (nodes, their stored properties, connections) as JSON
## to the job's `result` path. Instances nothing, so no node's code runs; loading compiles the
## scripts, which runs their `static var` initialisers and `_static_init`. Jobs and results are
## JSON, so their Dictionaries and Arrays stay untyped.

const VALUE_CHARS := 120


func _initialize() -> void:
	_run.call_deferred()


func _run() -> void:
	var job: Variant = JSON.parse_string(
		FileAccess.get_file_as_string(OS.get_environment("GODOT_CLI_JOB"))
	)
	if not job is Dictionary:
		printerr("ERROR: godot-cli can't read the job in $GODOT_CLI_JOB.")
		quit(2)
		return
	var result := {"ok": false, "error": ""}
	var packed := load(String(job.scene)) as PackedScene
	if packed == null:
		result.error = "can't load %s as a PackedScene" % job.scene
		printerr("ERROR: godot-cli: " + result.error)
	else:
		var state := packed.get_state()
		result.merge({"ok": true, "nodes": _nodes(state), "connections": _connections(state)}, true)
	var file := FileAccess.open(String(job.result), FileAccess.WRITE)
	if file != null:
		file.store_string(JSON.stringify(result))
		file.close()
	quit(0 if result.ok else 1)


func _nodes(state: SceneState) -> Array:
	var nodes: Array = []
	for index: int in state.get_node_count():
		var node := {
			"path": String(state.get_node_path(index)),
			"name": String(state.get_node_name(index)),
			"type": String(state.get_node_type(index)),
			"groups": Array(state.get_node_groups(index)),
			"instance": "",
			"script": "",
			"unique": false,
			"placeholder": state.is_node_instance_placeholder(index),
			"props": [],
		}
		var instance := state.get_node_instance(index)
		if instance != null:
			node.instance = instance.resource_path
			if node.type.is_empty():
				node.type = _root_type(instance)
		for property: int in state.get_node_property_count(index):
			var name := String(state.get_node_property_name(index, property))
			var value: Variant = state.get_node_property_value(index, property)
			if name == "script":
				node.script = _show(value)
			elif name == "unique_name_in_owner":
				node.unique = bool(value)
			else:
				node.props.append([name, _show(value)])
		nodes.append(node)
	return nodes


## The type of an instanced scene's root, following inherited scenes to the one that sets it.
func _root_type(scene: PackedScene) -> String:
	var state := scene.get_state()
	while state != null:
		if state.get_node_count() > 0 and not String(state.get_node_type(0)).is_empty():
			return String(state.get_node_type(0))
		var base := state.get_node_instance(0) if state.get_node_count() > 0 else null
		state = base.get_state() if base != null else null
	return ""


func _connections(state: SceneState) -> Array:
	var found: Array = []
	for index: int in state.get_connection_count():
		var entry := {
			"source": String(state.get_connection_source(index)),
			"signal": String(state.get_connection_signal(index)),
			"target": String(state.get_connection_target(index)),
			"method": String(state.get_connection_method(index)),
			"flags": state.get_connection_flags(index),
			"binds": state.get_connection_binds(index).size(),
			"unbinds": state.get_connection_unbinds(index),
		}
		found.append(entry)
	return found


func _show(value: Variant) -> String:
	if value is Resource:
		var resource: Resource = value
		if resource.resource_path.is_empty() or resource.resource_path.contains("::"):
			return "<built-in %s>" % resource.get_class()
		return resource.resource_path
	var text := var_to_str(value).replace("\n", " ")
	return text if text.length() <= VALUE_CHARS else text.substr(0, VALUE_CHARS) + "..."
