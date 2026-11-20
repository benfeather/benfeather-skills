extends SceneTree
## Runs the extension's GDScript tests: each method named test_* of each *_test.gd in this folder,
## on a fresh instance. It prints a TEST line per test and a TEST PASS or TEST FAIL tally, and quits
## with 1 when a test failed.

const Case := preload("case.gd")
const FOLDER := "res://tests"


func _initialize() -> void:
	var failed := 0
	for file: String in DirAccess.get_files_at(FOLDER):
		if file.ends_with("_test.gd"):
			failed += _run_file(FOLDER.path_join(file))
	print("TEST PASS" if failed == 0 else "TEST FAIL %d" % failed)
	quit(1 if failed > 0 else 0)


## Runs one test file's tests, returning how many failed.
func _run_file(path: String) -> int:
	var script := load(path) as GDScript
	if script == null or not script.can_instantiate():
		print("TEST FAIL %s doesn't compile" % path)
		return 1
	var failed := 0
	for method: Dictionary in script.get_script_method_list():
		var name := str(method.get("name", ""))
		if not name.begins_with("test_"):
			continue
		var case: Case = script.new()
		case.tree = self
		case.call(name)
		case.finish()
		var label := "%s:%s" % [path.get_file(), name]
		if case.failures.is_empty():
			print("TEST ok %s" % label)
		else:
			print("TEST FAIL %s: %s" % [label, "; ".join(case.failures)])
			failed += 1
	return failed
