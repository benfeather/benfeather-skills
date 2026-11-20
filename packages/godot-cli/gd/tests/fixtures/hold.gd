extends Resource
## A resource with typed properties for resource_write, one of which drops every value set.

## A transform, which refuses a String.
@export var hip := Transform3D.IDENTITY
## A float.
@export var speed := 1.0
## A float whose setter keeps what it holds.
@export var locked := 1.0:
	set(_value):
		pass
## A typed array, which the toolkit's fitter types.
@export var items: Array[int] = []
## A resource, external or embedded.
@export var inner: Resource
## A value the file never saves.
var scratch := 0
