@tool
extends RefCounted
## The instance root's place: the properties that position a node, which the fresh instance takes
## from the old one.

const GodotDevPlan := preload("plan.gd")

## The properties that place a node, by the class that has them, in the order they're set.
const _PLACE: Dictionary[StringName, Array] = {
	&"Node3D": [&"transform"],
	&"Node2D": [&"position", &"rotation", &"scale", &"skew"],
	&"Control":
	[
		&"anchor_left",
		&"anchor_top",
		&"anchor_right",
		&"anchor_bottom",
		&"offset_left",
		&"offset_top",
		&"offset_right",
		&"offset_bottom",
		&"rotation",
		&"scale",
		&"pivot_offset",
	],
}


## Gives the fresh instance the old one's effective local transform: what the old scene's root
## stores, or its class's default. The edited scene's overrides are set over it afterwards.
static func keep_place(plan: GodotDevPlan) -> void:
	var kind := _kind(plan.old)
	if kind.is_empty():
		return
	if not plan.fresh.is_class(kind):
		plan.lost.append(
			(
				"transform (the old root is a %s, the new one a %s)"
				% [plan.old.get_class(), plan.fresh.get_class()]
			)
		)
		return
	var stored := _root_values(plan.old.scene_file_path)
	for name: StringName in _PLACE[kind]:
		plan.fresh.set(
			name,
			stored.get(name, ClassDB.class_get_property_default_value(plan.old.get_class(), name))
		)


## The class among _PLACE's that the node is, or &"" for a node with no place.
static func _kind(node: Node) -> StringName:
	for kind: StringName in _PLACE:
		if node.is_class(kind):
			return kind
	return &""


## The property values a scene's root stores, its base scenes' included, by name.
static func _root_values(scene: String) -> Dictionary[StringName, Variant]:
	var values: Dictionary[StringName, Variant] = {}
	var packed := ResourceLoader.load(scene) as PackedScene
	var state := packed.get_state() if packed != null else null
	while state != null and state.get_node_count() > 0:
		for property: int in state.get_node_property_count(0):
			var name := state.get_node_property_name(0, property)
			if not values.has(name):
				values[name] = state.get_node_property_value(0, property)
		state = state.get_base_scene_state()
	return values
