@tool
extends RefCounted
## A node reference the edited scene stores, resolved in the final tree: a Node, or a typed array of
## them with its null slots kept.

## The node holding the reference.
var target: Node
## The property that holds it.
var property: StringName
## The value to set once the swap is made, and the value it replaces.
var value: Variant
var previous: Variant
