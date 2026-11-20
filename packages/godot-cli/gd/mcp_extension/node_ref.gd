@tool
extends RefCounted
## A property the replacement sets on a node that stays: a node reference resolved in the final tree
## (a Node, or a typed array of them with its null slots kept), or NodePaths rewritten for it.

## The node holding the reference.
var target: Node
## The property that holds it.
var property: StringName
## The value to set once the swap is made, and the value it replaces.
var value: Variant
var previous: Variant
