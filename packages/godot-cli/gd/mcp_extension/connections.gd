@tool
extends RefCounted
## The connections a replacement moves: planning each from the edited scene's SceneState, and
## matching a node's live connections against them.

const GodotDevLink := preload("link.gd")
const GodotDevPlan := preload("plan.gd")
const GodotDevScenePaths := preload("scene_paths.gd")

## Object's CONNECT_INHERITED (Godot 4.6: object.h), which the editor sets on a connection an
## instance brings and scripts can't name; SceneState stores the flags without it.
const _CONNECT_INHERITED := 32


## Plans each connection the edited scene authored with an end among the instance's own nodes: the
## old one to undo, if it's made, and the new one, if both ends after have the signal and method;
## one that can't be made goes in lost. Returns the connections the new scene already makes
## differently.
static func plan_links(plan: GodotDevPlan, state: SceneState) -> Array[String]:
	var conflicts: Array[String] = []
	for index: int in state.get_connection_count():
		var source_path := GodotDevScenePaths.from_root(state.get_connection_source(index))
		var target_path := GodotDevScenePaths.from_root(state.get_connection_target(index))
		if not (plan.is_internal(source_path) or plan.is_internal(target_path)):
			continue
		var link := GodotDevLink.new()
		link.signal_name = state.get_connection_signal(index)
		link.method = state.get_connection_method(index)
		link.binds = state.get_connection_binds(index)
		link.unbinds = state.get_connection_unbinds(index)
		link.flags = state.get_connection_flags(index)
		link.label = (
			"connection %s from %s to %s on %s"
			% [link.signal_name, source_path, link.method, target_path]
		)
		var source_before := plan.root.get_node_or_null(NodePath(source_path))
		var target_before := plan.root.get_node_or_null(NodePath(target_path))
		if source_before != null and target_before != null:
			link.before = made(source_before, link, target_before)
			link.source_before = source_before if link.before.is_valid() else null
		var conflict := _plan_after(plan, link, source_path, target_path)
		if not conflict.is_empty():
			conflicts.append(conflict)
		if link.source != null or link.source_before != null:
			plan.links.append(link)
	return conflicts


## The source's connection that is exactly the link's to the target: method, binds, unbinds and
## flags; an invalid Callable when there is none.
static func made(source: Node, link: GodotDevLink, target: Node) -> Callable:
	for connection: Dictionary in source.get_signal_connection_list(link.signal_name):
		var callable: Callable = connection.get("callable")
		var flags := int(connection.get("flags", 0)) & ~_CONNECT_INHERITED
		var is_end := callable.get_object() == target and callable.get_method() == link.method
		var is_binding := (
			callable.get_bound_arguments() == link.binds
			and callable.get_unbound_arguments_count() == link.unbinds
		)
		if is_end and is_binding and flags == link.flags:
			return callable
	return Callable()


## One incoming connection as a snapshot line: its source and target by instance id, the signal and
## method, the binds, unbinds and flags, the editor's inherited mark aside.
static func line(connection: Dictionary) -> String:
	var source_signal: Signal = connection.get("signal")
	var callable: Callable = connection.get("callable")
	var flags := int(connection.get("flags", 0)) & ~_CONNECT_INHERITED
	return (
		"connection %d.%s -> %d.%s %s -%d %d"
		% [
			source_signal.get_object_id(),
			source_signal.get_name(),
			callable.get_object_id(),
			callable.get_method(),
			callable.get_bound_arguments(),
			callable.get_unbound_arguments_count(),
			flags,
		]
	)


## Plans the connection between the nodes a link joins after the replacement; returns why the new
## scene conflicts with it, or "".
static func _plan_after(
	plan: GodotDevPlan, link: GodotDevLink, source_path: String, target_path: String
) -> String:
	var source := plan.node_after(source_path)
	link.target = plan.node_after(target_path)
	var missing := _missing_end(source, link)
	if not missing.is_empty():
		plan.lost.append("%s (%s)" % [link.label, missing])
		return ""
	link.callable = _bound(Callable(link.target, link.method), link)
	if made(source, link, link.target).is_valid():
		return ""
	if _is_taken(source, link):
		return "%s (with other binds or flags)" % link.label
	link.source = source
	return ""


## Whether the source already connects the signal to the link's target and method, however bound:
## Godot refuses a second such connection.
static func _is_taken(source: Node, link: GodotDevLink) -> bool:
	for connection: Dictionary in source.get_signal_connection_list(link.signal_name):
		var callable: Callable = connection.get("callable")
		if callable.get_object() == link.target and callable.get_method() == link.method:
			return true
	return false


## The callable a scene makes for a connection: the binds added, then the unbinds, as SceneState
## does.
static func _bound(callable: Callable, link: GodotDevLink) -> Callable:
	var bound := callable.bindv(link.binds) if not link.binds.is_empty() else callable
	return bound.unbind(link.unbinds) if link.unbinds > 0 else bound


## What a connection lacks after the replacement, from the source to the link's target, or "" when
## both ends have the signal and method. A script that isn't a tool script runs as a placeholder in
## the editor, so its own lists are read too.
static func _missing_end(source: Node, link: GodotDevLink) -> String:
	if source == null:
		return "no source node"
	if not _has_signal(source, link.signal_name):
		return "no signal %s" % link.signal_name
	if link.target == null:
		return "no target node"
	if not _has_method(link.target, link.method):
		return "no method %s" % link.method
	return ""


## Whether the node has the signal, its placeholder script's included.
static func _has_signal(node: Node, name: StringName) -> bool:
	if node.has_signal(name):
		return true
	var script := node.get_script() as Script
	while script != null:
		if script.has_script_signal(name):
			return true
		script = script.get_base_script()
	return false


## Whether the node has the method, its placeholder script's included.
static func _has_method(node: Node, name: StringName) -> bool:
	if node.has_method(name):
		return true
	var script := node.get_script() as Script
	while script != null:
		for info: Dictionary in script.get_script_method_list():
			if info.get("name") == name:
				return true
		script = script.get_base_script()
	return false
