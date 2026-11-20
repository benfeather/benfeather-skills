@tool
extends RefCounted
## One connection the edited scene authored with an end among the instance's own nodes: the one made
## between the old nodes, if any, and the one to make between the nodes it joins after, if it can.

## The signal and the method it calls, as the scene stores them.
var signal_name: StringName
var method: StringName
## The bound arguments, the unbound count and the flags the scene stores.
var binds: Array
var unbinds: int
var flags: int
## The connection as lost names it.
var label: String
## The source the old connection leaves from, and its callable; null when it isn't made.
var source_before: Node
var before: Callable
## The ends after the replacement, and the callable to connect; source null when it can't be made.
var source: Node
var target: Node
var callable: Callable
