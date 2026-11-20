@tool
extends RefCounted
## The replacement as ordered steps, each with the calls that make it, the calls that undo it, and a
## check of what didn't take. It applies the steps itself, so the editor's history records only a
## replacement that took, and a failed one undoes only the steps that ran. Undo calls run in the
## order they're added, so a step's undo can rely on the undo of the steps before it.

var _do: Array[GodotDevOp] = []
var _undo: Array[GodotDevOp] = []
var _checks: Array[Callable] = []
var _ran := 0


## Starts a step, whose check returns what of it didn't take.
func step(check: Callable) -> void:
	_checks.append(check)


## Adds a call that makes the current step.
func forward(target: Object, method: StringName, args: Array = []) -> void:
	_do.append(_op(target, method, args))


## Adds a call that undoes the current step.
func back(target: Object, method: StringName, args: Array = []) -> void:
	_undo.append(_op(target, method, args))


## Runs the steps in order and returns the problems of the first that didn't take, after which it
## stops.
func apply() -> Array[String]:
	for index: int in _checks.size():
		for op: GodotDevOp in _do:
			if op.step == index:
				op.target.callv(op.method, op.args)
		_ran = index + 1
		var problems: Array[String] = _checks[index].call()
		if not problems.is_empty():
			return problems
	return []


## Undoes the steps that ran.
func compensate() -> void:
	for op: GodotDevOp in _undo:
		if op.step < _ran:
			op.target.callv(op.method, op.args)
	_ran = 0


## Records the applied steps in the context's history as one action, without running them again;
## the made and replaced objects live as long as the action can bring them back.
func register(context: Object, made: Object, replaced: Object) -> void:
	var history := EditorInterface.get_editor_undo_redo()
	history.create_action("Replace Instance", UndoRedo.MERGE_DISABLE, context)
	for op: GodotDevOp in _do:
		history.callv(&"add_do_method", [op.target, op.method] + op.args)
	for op: GodotDevOp in _undo:
		history.callv(&"add_undo_method", [op.target, op.method] + op.args)
	history.add_do_reference(made)
	history.add_undo_reference(replaced)
	history.commit_action(false)


func _op(target: Object, method: StringName, args: Array) -> GodotDevOp:
	assert(not _checks.is_empty(), "A call belongs to a step: call step() first.")
	var op := GodotDevOp.new()
	op.target = target
	op.method = method
	op.args = args
	op.step = _checks.size() - 1
	return op


## One call a step makes, forward or back.
class GodotDevOp:
	## The object called.
	var target: Object
	## The method called on it.
	var method: StringName
	## The call's arguments.
	var args: Array
	## The index of the step the call belongs to.
	var step: int
