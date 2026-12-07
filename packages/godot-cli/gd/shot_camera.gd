extends RefCounted
## How scene shot aims a temporary camera from its --at point at its --look point.

## Below this, a look's horizontal part counts as none: the look is straight up or down.
const VERTICAL_EPSILON := 1e-5


## The camera basis looking along direction (a unit vector), rolled as Basis.looking_at(direction,
## Vector3.UP) rolls it, so the screen's top leans the way the look leans, however near vertical.
## A look straight up or down has no lean, and puts -z (north) at the top.
static func looking(direction: Vector3) -> Basis:
	var level := Vector2(direction.x, direction.z)
	# The part of Vector3.UP across the look, written so it keeps its precision near vertical, where
	# UP - direction * direction.y would cancel to noise.
	var up := Vector3(
		-direction.x * direction.y, level.length_squared(), -direction.z * direction.y
	)
	if level.length() < VERTICAL_EPSILON:
		up = Vector3.FORWARD
	var back := -direction
	var y := up.normalized()
	return Basis(y.cross(back), y, back)
