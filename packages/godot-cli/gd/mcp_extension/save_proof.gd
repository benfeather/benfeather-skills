@tool
extends RefCounted
## What shows a save wrote the scene file: the file's md5 and modified time before the save and
## after it, and whether the editor still holds unsaved changes for the scene, which Godot below 4.7
## can't tell.

const GodotDevScenePaths := preload("scene_paths.gd")

## The file's md5 before the save.
var md5_before: String
## The file's md5 after the save.
var md5_after: String
## The file's modified time before the save, in seconds.
var time_before: int
## The file's modified time after the save, in seconds.
var time_after: int
## Whether the editor can tell a scene's unsaved changes: Godot 4.7 and later.
var can_tell_unsaved: bool
## Whether the editor still held unsaved changes for the scene after the save.
var is_unsaved: bool


## Reads the file as it stands before the save.
func read_before(scene: String) -> void:
	md5_before = FileAccess.get_md5(scene)
	time_before = FileAccess.get_modified_time(scene)


## Reads the file and the editor's unsaved scenes once the save returns.
func read_after(scene: String) -> void:
	md5_after = FileAccess.get_md5(scene)
	time_after = FileAccess.get_modified_time(scene)
	can_tell_unsaved = EditorInterface.has_method(&"get_unsaved_scenes")
	is_unsaved = GodotDevScenePaths.is_unsaved(scene)


## Why the save can't count as written, or "" when it can: the file's bytes or modified time
## changed, or they didn't because the editor held those same bytes, which only an editor that tells
## its unsaved scenes can vouch for. Without that, an unchanged file reads as a failed write, since
## the bytes on disk may come from elsewhere (a checkout, an earlier save).
func problem() -> String:
	if is_unsaved:
		return "the scene still has unsaved changes"
	if md5_after != md5_before or time_after > time_before or can_tell_unsaved:
		return ""
	return "nothing shows the file was written: its bytes and modified time are unchanged"
