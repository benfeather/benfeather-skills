@tool
extends RefCounted
## The scene state a failure names: how the edited scene stands after it. A failure's hint starts
## "scene_state: <state>.", as the toolkit passes on only a failure's success, error, code and hint.

## The scene state of a failure that left the scene as it was.
const UNCHANGED := "unchanged"
## The scene state of a failed save that left the replacement in the editor and the file as it was.
const REPLACED_UNSAVED := "replaced_unsaved"
## The scene state of a failure whose effect on the scene the extension couldn't confirm.
const UNKNOWN := "unknown"


## The error with its scene state leading its hint.
static func failed(error: Dictionary, scene_state: String) -> Dictionary:
	error["hint"] = ("scene_state: %s. %s" % [scene_state, error.get("hint", "")]).strip_edges()
	return error
