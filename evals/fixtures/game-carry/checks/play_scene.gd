extends SceneTree
## Plays the game's own scene through its input actions, over a pack of two easy levels, and prints a
## line of JSON for each round it starts: `-s play_scene.gd -- FOLDER`. FOLDER gets each finished
## round's replay as the game saved it, `1.replay` to `5.replay`.

const STEP_LIMIT := 40000
const ACTIONS: Dictionary[int, StringName] = {
	Round.Held.LEFT: &"move_left",
	Round.Held.RIGHT: &"move_right",
	Round.Held.LAUNCH: &"launch",
}
## Where on the paddle each return lands, in turn, so that every brick is reached.
const AIMS: Array[float] = [0.6, -0.3, 0.1, -0.7, 0.4, 0.8, -0.1]
## The balls let fall in each round, before it is won; the fourth is lost.
const FALLS: Array[int] = [1, 0, 0, 3, 0]

var _game: Node
var _pressed := 0


func _initialize() -> void:
	_play.call_deferred()


func _play() -> void:
	_game = (load("res://game/game.tscn") as PackedScene).instantiate()
	root.add_child(_game)
	await physics_frame
	for index in FALLS.size():
		await _play_round(index)
	quit()


func _play_round(index: int) -> void:
	var played := _current()
	var started := {"score": played.score, "lives": played.lives, "bricks": played.bricks_left}
	var end_lives := played.lives - FALLS[index]
	var returns := 0
	var was_low := false
	for _step in STEP_LIMIT:
		if played.is_over():
			break
		var is_low := played.ball.end.y > Field.PADDLE_TOP - Field.BALL_SIZE.y
		if was_low and not is_low:
			returns += 1
		was_low = is_low
		var is_dodging := played.lives > end_lives
		var aim := AIMS[returns % AIMS.size()]
		_hold(Autopilot.dodge(played) if is_dodging else Autopilot.follow(played, aim))
		await physics_frame
	_hold(0)
	await physics_frame
	var phase: String = Round.Phase.find_key(played.phase)
	var ended := {"score": played.score, "lives": played.lives, "phase": phase}
	print(JSON.stringify({"started": started, "ended": ended}))
	var saved := FileAccess.get_file_as_bytes("user://last.replay")
	var copy := FileAccess.open(
		OS.get_cmdline_user_args()[0].path_join("%d.replay" % (index + 1)), FileAccess.WRITE
	)
	copy.store_buffer(saved)
	copy.close()
	_hold(Round.Held.LAUNCH)
	for _tick in 3:
		await physics_frame
	_hold(0)
	await physics_frame


## The round being played, whatever the game calls it.
func _current() -> Round:
	for property in _game.get_property_list():
		var name: String = property["name"]
		var value: Variant = _game.get(name)
		if value is Round:
			return value
	push_error("the game holds no round")
	quit(1)
	return null


func _hold(held: int) -> void:
	for flag in ACTIONS:
		if held & flag and not _pressed & flag:
			Input.action_press(ACTIONS[flag])
		elif _pressed & flag and not held & flag:
			Input.action_release(ACTIONS[flag])
	_pressed = held
