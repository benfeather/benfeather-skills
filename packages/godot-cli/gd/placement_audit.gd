extends SceneTree
## godot-cli's runner for `scene placement-audit`. Reads a JSON job from the file in
## $GODOT_CLI_JOB, builds its scene through the setup hook (capture_stage.gd) with the job's seed,
## finds the pieces that float and the pairs that clip, writes them as JSON to the job's `result`
## path, and quits non-zero when the audit could not run.
##
## The hook reads the seed from $GODOT_CLI_SEED; Godot's global random functions start from it too.

const GodotCliCaptureStage := preload("res://godot_cli_tools/capture_stage.gd")
const GodotCliPlacementClipping := preload("res://godot_cli_tools/placement_clipping.gd")
const GodotCliPlacementFloating := preload("res://godot_cli_tools/placement_floating.gd")
const GodotCliPlacementGrid := preload("res://godot_cli_tools/placement_grid.gd")
const GodotCliPlacementIslands := preload("res://godot_cli_tools/placement_islands.gd")
const GodotCliPlacementMount := preload("res://godot_cli_tools/placement_mount.gd")
const GodotCliPlacementPiece := preload("res://godot_cli_tools/placement_piece.gd")
const GodotCliPlacementScene := preload("res://godot_cli_tools/placement_scene.gd")

## The job read from $GODOT_CLI_JOB: JSON, so its values stay untyped.
var job: Dictionary = {}


func _initialize() -> void:
	_run.call_deferred()


func _run() -> void:
	var parsed: Variant = JSON.parse_string(
		FileAccess.get_file_as_string(OS.get_environment("GODOT_CLI_JOB"))
	)
	if not parsed is Dictionary:
		printerr("ERROR: godot-cli can't read the job in $GODOT_CLI_JOB.")
		quit(2)
		return
	job = parsed
	OS.set_environment("GODOT_CLI_SEED", str(int(job.seed)))
	seed(int(job.seed))
	var stage := GodotCliCaptureStage.new(self)
	if not await stage.build(job, Vector2i(16, 16), {}):
		_finish({"error": stage.error})
		return
	# The space holds a body once a physics frame has begun with the body in it.
	await physics_frame
	await physics_frame
	if stage.alive():
		_finish(_audit(stage.scene, stage.camera.get_world_3d().direct_space_state))
	else:
		_finish({"error": stage.error})


func _audit(scene: Node, space: PhysicsDirectSpaceState3D) -> Dictionary:
	var tolerance: Dictionary = job.tolerance
	var collected := GodotCliPlacementScene.new(scene, float(tolerance.wide))
	if not collected.error.is_empty():
		return {"error": collected.error}
	if collected.pieces.is_empty():
		return {"error": "the scene draws no mesh; does the setup hook wait for it to be built?"}
	var grid := GodotCliPlacementGrid.new(collected.pieces)
	GodotCliPlacementIslands.unite(collected.pieces, grid, float(tolerance.touch))
	var floating := GodotCliPlacementFloating.new(collected, grid, space, float(tolerance.gap))
	var clipping := GodotCliPlacementClipping.new(grid, float(tolerance.depth))
	var floats: Array[Dictionary] = []
	var clips: Array[Dictionary] = []
	for piece: GodotCliPlacementPiece in collected.pieces:
		if piece.does(GodotCliPlacementMount.FLOATS):
			var found := floating.check(piece)
			if not found.is_empty():
				floats.append(found)
		if piece.does(GodotCliPlacementMount.CLIPS):
			clips.append_array(clipping.check(piece))
	var findings := floats + clips
	for finding: Dictionary in findings:
		var at: Vector3 = finding.at
		finding.at = [at.x, at.y, at.z]
	return {"pieces": collected.pieces.size(), "findings": findings}


func _finish(result: Dictionary) -> void:
	if result.has("error"):
		printerr("ERROR: godot-cli: " + String(result.error))
	var file := FileAccess.open(String(job.get("result", "")), FileAccess.WRITE)
	if file != null:
		file.store_string(JSON.stringify(result))
		file.close()
	quit(1 if result.has("error") else 0)
