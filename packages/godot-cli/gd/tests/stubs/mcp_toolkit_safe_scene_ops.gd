extends Node
## godot_mcp_toolkit's MCPToolkitSafeSceneOps for the tests, which run without an editor to save
## with: an autoload of that name whose save always fails.


## Whether the filesystem scan is idle; with no editor, it always is.
static func wait_for_scan_idle() -> bool:
	return true


## Saving the edited scene, which can't happen without an editor.
static func save_scene() -> Dictionary:
	return {"success": false, "error": "the tests run without an editor"}
