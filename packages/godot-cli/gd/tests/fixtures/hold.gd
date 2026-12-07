class_name HoldFixture
extends Resource
## A resource with typed properties for resource_write, one of which drops every value set.

## The moods mode takes, 0 and 4.
enum Mode { CALM, WILD = 4 }

## A script with no class_name, known only by itself.
const Loose := preload("loose.gd")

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
## A typed array of resources, which refuses another class.
@export var textures: Array[Texture2D] = []
## A resource, external or embedded.
@export var inner: Resource
## A texture, which refuses a resource of another class.
@export var tex: Texture2D
## An enum, which holds only its values.
@export var mode := Mode.CALM
## An untyped array, whose inline resources are fitted as at the top.
@export var bag: Array = []
## A dictionary, whose inline resources are fitted as at the top.
@export var table: Dictionary = {}
## A typed dictionary, whose JSON numbers are held as ints.
@export var counts: Dictionary[String, int] = {}
## A typed dictionary of resources by int, whose JSON keys are text.
@export var shelves: Dictionary[int, Texture2D] = {}
## A typed array of a script with no class_name.
@export var looses: Array[Loose] = []
## A value the file never saves.
var scratch := 0
