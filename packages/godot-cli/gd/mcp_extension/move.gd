@tool
extends RefCounted
## One added child: where it moves, and the owner of each node in its subtree before and after; an
## owner after is null where the new scene has no node to take that owner's place.

## The added child.
var node: Node
## Its name, which it keeps.
var name: StringName
## Its path from the scene root before the move.
var path: String
## Its path from the scene root after the move.
var path_after: String
## Its parent before the move.
var from: Node
## The node it moves under.
var to: Node
## Its index under its parent before the move.
var index: int
## The nodes of its subtree with an owner.
var owned: Array[Node] = []
## Each owned node's owner before the move.
var owners_before: Array[Node] = []
## Each owned node's owner after the move, null where the new scene has none to take its place.
var owners_after: Array[Node] = []
## The subtree's nodes the scene opens as editable children.
var editable: Array[Node] = []
