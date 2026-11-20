@tool
extends RefCounted
## Plans a replacement before anything in the scene changes: checks the call, instantiates the new
## scene, and fills the plan with what the swap keeps, or returns the error that refuses it.

const GodotDevConnections := preload("connections.gd")
const GodotDevMove := preload("move.gd")
const GodotDevNodeRefs := preload("node_refs.gd")
const GodotDevPlacement := preload("placement.gd")
const GodotDevPlan := preload("plan.gd")
const GodotDevScenePaths := preload("scene_paths.gd")


## Fills the plan's root, old node and fresh instance, or returns the error that stops the call
## before anything in the scene changes.
static func validate(params: Dictionary, plan: GodotDevPlan) -> Dictionary:
	var scene := str(params.get("scene", ""))
	plan.new_scene = str(params.get("new_scene", ""))
	plan.root = EditorInterface.get_edited_scene_root()
	if (
		plan.root == null
		or (
			GodotDevScenePaths.canonical(plan.root.scene_file_path)
			!= GodotDevScenePaths.canonical(scene)
		)
	):
		return MCPToolkitError.fail(
			"NO_SCENE", "%s is not the edited scene; open it first." % scene
		)
	if GodotDevScenePaths.is_unsaved(scene):
		return MCPToolkitError.fail(
			"INVALID_STATE", "%s has unsaved changes; save or revert them first." % scene
		)
	var wanted := str(params.get("node_path", ""))
	plan.old = plan.root.get_node_or_null(NodePath(wanted))
	if plan.old == null:
		return MCPToolkitError.fail("NOT_FOUND", "The scene has no node %s." % wanted)
	if plan.old == plan.root or plan.old.scene_file_path.is_empty():
		return MCPToolkitError.fail(
			"INVALID_PARAMS", "%s is not an instanced node below the root." % wanted
		)
	if plan.old.owner != plan.root:
		var message := (
			"%s belongs to another instance, not the edited scene; replace it in its own "
			+ "scene."
		)
		return MCPToolkitError.fail("INVALID_PARAMS", message % wanted)
	return instantiate(scene, wanted, plan)


## Plans everything the swap keeps, or returns the error that refuses it with the scene unchanged.
static func plan_swap(plan: GodotDevPlan) -> Dictionary:
	# The scene as saved holds only what it authored; packing the edited root instead would take in
	# runtime state, such as what a @tool script's _ready sets. The scene has no unsaved changes, so
	# the file is current.
	var scene := plan.root.scene_file_path
	var packed := (
		ResourceLoader.load(scene, "PackedScene", ResourceLoader.CACHE_MODE_IGNORE) as PackedScene
	)
	if packed == null:
		var message := "%s could not be loaded to read its overrides; the scene is unchanged."
		return MCPToolkitError.fail("LOAD_FAILED", message % scene)
	var state := packed.get_state()
	var collisions := _plan_moves(plan, _added(plan))
	if not collisions.is_empty():
		var message := (
			"Added children would be renamed, breaking the paths that name them: %s; rename "
			+ "them first. The scene is unchanged."
		)
		return MCPToolkitError.fail(
			"INVALID_STATE", message % "; ".join(PackedStringArray(collisions))
		)
	GodotDevPlacement.keep_place(plan)
	GodotDevNodeRefs.keep_overrides(plan, state)
	_keep_editable(plan)
	var conflicts := GodotDevConnections.plan_links(plan, state)
	if not conflicts.is_empty():
		var message := (
			"The new scene already makes these connections differently: %s. The scene is "
			+ "unchanged."
		)
		return MCPToolkitError.fail(
			"INVALID_STATE", message % "; ".join(PackedStringArray(conflicts))
		)
	return {}


## Checks the new scene against the edited one and the old node, then fills the plan's place and
## fresh instance, or returns the error that stops the call.
static func instantiate(scene: String, wanted: String, plan: GodotDevPlan) -> Dictionary:
	var target := GodotDevScenePaths.canonical(plan.new_scene)
	if target == GodotDevScenePaths.canonical(plan.old.scene_file_path):
		return MCPToolkitError.fail(
			"INVALID_PARAMS", "%s already instances %s." % [wanted, plan.new_scene]
		)
	var home := GodotDevScenePaths.canonical(scene)
	if target == home or GodotDevScenePaths.depends_on(target, home, {}):
		var message := "%s is or depends on %s, so instancing it there would make a cycle."
		return MCPToolkitError.fail("INVALID_PARAMS", message % [plan.new_scene, scene])
	plan.path = str(plan.root.get_path_to(plan.old))
	plan.parent = plan.old.get_parent()
	plan.index = plan.old.get_index()
	plan.owner = plan.old.owner
	var packed := ResourceLoader.load(plan.new_scene) as PackedScene
	if packed == null:
		return MCPToolkitError.fail("LOAD_FAILED", "%s is not a scene." % plan.new_scene)
	plan.fresh = packed.instantiate(PackedScene.GEN_EDIT_STATE_INSTANCE)
	if plan.fresh == null:
		return MCPToolkitError.fail(
			"FAILED", "%s could not be instantiated; the scene is unchanged." % plan.new_scene
		)
	plan.fresh.name = plan.old.name
	return {}


## The topmost nodes the edited scene added under the instance, their paths recorded in the plan.
static func _added(plan: GodotDevPlan) -> Array[Node]:
	var added: Array[Node] = []
	for node: Node in GodotDevScenePaths.subtree(plan.old):
		var parent := node.get_parent()
		if (
			node != plan.old
			and node.owner == plan.root
			and (parent == plan.old or parent.owner != plan.root)
		):
			added.append(node)
			plan.added_paths.append(str(plan.root.get_path_to(node)))
	return added


## Plans where each added child moves: the node at its parent's path in the fresh instance, or its
## root when the new scene lacks that path. Returns the children whose name a node there already
## has.
static func _plan_moves(plan: GodotDevPlan, added: Array[Node]) -> Array[String]:
	var collisions: Array[String] = []
	var taken: Dictionary[String, bool] = {}
	for child: Node in added:
		var move := GodotDevMove.new()
		move.node = child
		move.name = child.name
		move.from = child.get_parent()
		move.index = child.get_index()
		var parent_path := plan.old.get_path_to(move.from)
		move.to = plan.fresh.get_node_or_null(parent_path)
		if move.to == null:
			move.to = plan.fresh
			plan.lost.append(
				"%s's parent %s (moved to the instance root)" % [child.name, parent_path]
			)
		move.path = str(plan.root.get_path_to(child))
		var under := "" if move.to == plan.fresh else "/%s" % plan.fresh.get_path_to(move.to)
		move.path_after = "%s%s/%s" % [plan.path, under, child.name]
		var key := "%d/%s" % [move.to.get_instance_id(), child.name]
		if move.to.get_node_or_null(NodePath(String(child.name))) != null or taken.has(key):
			collisions.append("%s under %s" % [child.name, plan.fresh.get_path_to(move.to)])
		taken[key] = true
		_plan_owners(plan, move)
		plan.moves.append(move)
	return collisions


## Records every owner in the moved subtree, for undo to restore, and the node that takes each
## owner's place after; taking a node out of the tree clears an owner that is no longer its
## ancestor, so the move sets them again. An owner with no stand-in, or one that wouldn't be an
## ancestor, goes in lost.
static func _plan_owners(plan: GodotDevPlan, move: GodotDevMove) -> void:
	for node: Node in GodotDevScenePaths.subtree(move.node):
		if plan.root.is_editable_instance(node):
			move.editable.append(node)
		if node.owner == null:
			continue
		var owner_after := plan.node_after(str(plan.root.get_path_to(node.owner)))
		if owner_after != null and not _will_own(plan, move, node, owner_after):
			owner_after = null
		if owner_after == null:
			plan.lost.append("owner of %s" % plan.root.get_path_to(node))
		move.owned.append(node)
		move.owners_before.append(node.owner)
		move.owners_after.append(owner_after)


## Whether a node will be an ancestor of a moved node after the move: inside the moved subtree above
## it, the node it moves under or above that in the fresh instance, or above the instance.
static func _will_own(
	plan: GodotDevPlan, move: GodotDevMove, node: Node, owner_after: Node
) -> bool:
	if owner_after == move.node or move.node.is_ancestor_of(owner_after):
		return owner_after.is_ancestor_of(node)
	if owner_after == move.to or owner_after.is_ancestor_of(move.to):
		return true
	return owner_after == plan.parent or owner_after.is_ancestor_of(plan.parent)


## Plans the editable-children marks the instance's own nodes carry, at the same paths in the fresh
## one.
static func _keep_editable(plan: GodotDevPlan) -> void:
	for node: Node in GodotDevScenePaths.subtree(plan.old):
		var is_own := plan.is_internal(str(plan.root.get_path_to(node)))
		if not (is_own and plan.root.is_editable_instance(node)):
			continue
		var inner := plan.old.get_path_to(node)
		plan.editable.append(inner)
		if plan.fresh.get_node_or_null(inner) == null:
			plan.lost.append("editable children of %s" % inner)
