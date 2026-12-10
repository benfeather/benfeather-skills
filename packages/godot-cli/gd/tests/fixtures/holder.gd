extends Node
## A node holding NodePaths in each kind of property a scene stores them in, and a signal to connect.

signal poked

## A NodePath.
@export var path: NodePath
## A typed array of NodePaths.
@export var paths: Array[NodePath] = []
## An untyped array, which may hold NodePaths among other values.
@export var untyped: Array = []
## An untyped dictionary, whose keys and values may be NodePaths.
@export var table: Dictionary = {}
## A dictionary typed to hold NodePaths.
@export var typed_table: Dictionary[String, NodePath] = {}


func _on_poked() -> void:
	pass
