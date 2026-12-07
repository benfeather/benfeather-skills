extends Node
## godot_mcp_toolkit's MCPToolkitSuccess for the tests, which run without the toolkit: an autoload
## of that name.


## A successful call's result, its data marked as a success.
static func ok(data: Dictionary = {}) -> Dictionary:
	data["success"] = true
	return data
