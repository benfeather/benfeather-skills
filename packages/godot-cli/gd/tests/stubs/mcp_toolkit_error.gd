extends Node
## godot_mcp_toolkit's MCPToolkitError for the tests, which run without the toolkit: an autoload of
## that name, with the failure shape the toolkit returns.


## A failed call's result.
static func fail(code: String, message: String, hint: String = "") -> Dictionary:
	var result := {"success": false, "error": message, "code": code}
	if not hint.is_empty():
		result["hint"] = hint
	return result
