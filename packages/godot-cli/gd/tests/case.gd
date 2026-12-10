extends RefCounted
## A test file's base: check records each expectation that fails, and finish frees what a test made.

## The tree the tests run on.
var tree: SceneTree
## The expectations that failed, one readable line each.
var failures: Array[String] = []


## Frees what the test made; a test file that makes nodes overrides it.
func finish() -> void:
	pass


## Records the expectation named when it doesn't hold.
func check(is_held: bool, what: String) -> void:
	if not is_held:
		failures.append(what)
