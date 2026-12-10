extends Resource
## The hold fixture's stored properties under another script, as a script moved or renamed declares
## them, with one of hold.gd's left out.

## A transform.
@export var hip := Transform3D.IDENTITY
## A float.
@export var speed := 1.0
## An int, as hold.gd's enum saves.
@export var mode := 0
## A resource, external or embedded.
@export var inner: Resource
