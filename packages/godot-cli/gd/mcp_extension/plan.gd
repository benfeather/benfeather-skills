@tool
extends RefCounted
## One replacement as it is planned: the nodes it swaps, what moves, and what it couldn't keep. It
## answers which node a path from the scene root names once the swap is made, and at what path.

const GodotDevLink := preload("link.gd")
const GodotDevMove := preload("move.gd")
const GodotDevNodeRef := preload("node_ref.gd")

## The edited scene's root.
var root: Node
## The instanced node being replaced.
var old: Node
## The new scene's instance, which takes the old node's place.
var fresh: Node
## The old node's parent, which the fresh instance takes.
var parent: Node
## The old node's index under its parent, which the fresh instance takes.
var index: int
## The old node's owner, which the fresh instance takes.
var owner: Node
## The instance's path from the scene root.
var path: String
## The new scene's path, as the call named it.
var new_scene: String
## The topmost nodes the edited scene added under the instance, and their paths from the root.
var added_paths: Array[String] = []
## The added children, each moved under the fresh instance.
var moves: Array[GodotDevMove] = []
## The instance's own nodes the scene opens as editable children, by path from the instance.
var editable: Array[NodePath] = []
## The node references to set once the swap is made.
var refs: Array[GodotDevNodeRef] = []
## The connections to move from the old nodes to the new.
var links: Array[GodotDevLink] = []
## What the replacement can't keep, one readable line each.
var lost: Array[String] = []


## Whether a path from the scene root names the instance or one of its own nodes, not an added one.
func is_internal(at: String) -> bool:
	return (at == path or at.begins_with(path + "/")) and not is_added(at)


## Whether a path from the scene root names an added child or a node below one: the nodes the
## replacement moves.
func is_added(at: String) -> bool:
	for added: String in added_paths:
		if at == added or at.begins_with(added + "/"):
			return true
	return false


## A path from the scene root, within the instance, as a path from the instance.
func inner(at: String) -> NodePath:
	return NodePath("." + at.trim_prefix(path))


## The node a path from the scene root names once the replacement is made; null for "".
func node_after(at: String) -> Node:
	if at.is_empty():
		return null
	if is_internal(at):
		return fresh.get_node_or_null(inner(at))
	return root.get_node_or_null(NodePath(at))


## The path from the scene root of the node a path names once the replacement is made: an added
## child's subtree at its new place, any other node at the same path; "" when none stands there.
func path_after(at: String) -> String:
	for move: GodotDevMove in moves:
		if at == move.path or at.begins_with(move.path + "/"):
			return move.path_after + at.trim_prefix(move.path)
	return at if node_after(at) != null else ""
