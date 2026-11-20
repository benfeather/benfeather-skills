extends RefCounted
## The toolkit's own value readers, from the release gdscript.test.ts copies into the test project.

const ToolkitReaders := preload("res://addons/godot_dev_mcp/toolkit_readers.gd")
const COERCE := preload("res://addons/godot_mcp_toolkit/contract/coerce.gd")
const FITTER := preload("res://addons/godot_mcp_toolkit/contract/declared_type_fitter.gd")


## The readers resource_write fits through, as the extension makes them in the editor.
static func readers() -> ToolkitReaders:
	return (
		ToolkitReaders
		. new(
			Callable(COERCE, &"coerce_value"),
			Callable(COERCE, &"check_resource_paths"),
			Callable(FITTER, &"fit"),
		)
	)
