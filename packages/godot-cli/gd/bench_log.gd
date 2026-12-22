extends Logger
## Counts the errors and warnings Godot logs, each as the line it prints, for `scene bench`. Godot
## may log from any thread, so a mutex guards the counts.

## What Godot prints before a message, by Logger.ErrorType.
const PREFIXES: Array[String] = ["ERROR: ", "WARNING: ", "SCRIPT ERROR: ", "SHADER ERROR: "]

var _counts: Dictionary[String, int] = {}
var _mutex := Mutex.new()


## The lines logged since the last take, as [{line, count}].
func take() -> Array[Dictionary]:
	_mutex.lock()
	var counts := _counts
	_counts = {}
	_mutex.unlock()
	var lines: Array[Dictionary] = []
	for line: String in counts:
		lines.append({"line": line, "count": counts[line]})
	return lines


# Logger's own signature.
# gdlint: disable=function-arguments-number
func _log_error(
	_function: String,
	_file: String,
	_line: int,
	code: String,
	rationale: String,
	_editor_notify: bool,
	error_type: int,
	_script_backtraces: Array[ScriptBacktrace]
) -> void:
	var line := PREFIXES[error_type] + (code if rationale.is_empty() else rationale)
	_mutex.lock()
	_counts[line] = _counts.get(line, 0) + 1
	_mutex.unlock()
