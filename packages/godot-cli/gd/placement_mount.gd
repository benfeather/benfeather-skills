extends RefCounted
## How a piece is meant to sit, as `scene placement-audit` reads it: a node group named PREFIX and
## one of CHECKS' names, which the node's descendants inherit until one has a mark of its own.

const PREFIX := "placement:"

const FLOATS := 1
const CLIPS := 2
const HOLDS := 4

## Each mount's part in the audit: whether its pieces are checked for floating and for clipping, and
## whether they hold up what stands on them.
const CHECKS: Dictionary[StringName, int] = {
	&"none": FLOATS | CLIPS | HOLDS,
	&"hung": CLIPS | HOLDS,
	&"contact": FLOATS | HOLDS,
	&"structure": HOLDS,
	&"ground": HOLDS,
	&"water": 0,
	&"attached": HOLDS,
	&"unseen": 0,
}


## The mounts node is marked with: none, one, or more by mistake, any of which may be unknown.
static func marks(node: Node) -> Array[StringName]:
	var found: Array[StringName] = []
	for group: StringName in node.get_groups():
		if group.begins_with(PREFIX):
			found.append(StringName(group.trim_prefix(PREFIX)))
	return found
