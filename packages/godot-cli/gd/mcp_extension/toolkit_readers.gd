@tool
extends RefCounted
## The toolkit's value readers that resource_write fits through, held as callables so the extension's
## tests can stand in for the toolkit, which they run without.

## Turns the toolkit's tagged wrappers ({"type": "Color", ...}, {"type": "Resource", "path": ...})
## and arrays into values, as Coerce.coerce_value: (raw) -> Variant.
var coerce: Callable
## The first Resource path a value names that doesn't load, or "", as Coerce.check_resource_paths:
## (raw) -> String.
var missing_resource: Callable
## Fits a value to a property's declared type, typed arrays included, as DeclaredTypeFitter.fit:
## (target, property, value) -> {"value", "warning", "error"}.
var fit_declared: Callable


func _init(coerce_value: Callable, check_paths: Callable, declared_fit: Callable) -> void:
	coerce = coerce_value
	missing_resource = check_paths
	fit_declared = declared_fit
