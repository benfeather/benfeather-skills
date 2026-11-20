@tool
extends RefCounted
## One added child: where it moves, and the owner of each node in its subtree before and after; an
## owner after is null where the new scene has no node to take that owner's place.

## The added child.
var node: Node
## Its name, which it keeps.
var name: StringName
## Its path from the scene root before the move, and after it.
var path: String
var path_after: String
## Its parent before the move, and the node it moves under.
var from: Node
var to: Node
## Its index under its parent before the move.
var index: int
## The nodes of its subtree with an owner, and each one's owner before and after the move.
var owned: Array[Node] = []
var owners_before: Array[Node] = []
var owners_after: Array[Node] = []
## The subtree's nodes the scene opens as editable children.
var editable: Array[Node] = []
