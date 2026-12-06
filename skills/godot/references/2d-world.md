# 2D world

Tile maps, 2D bodies, navigation and cameras. The rules in [physics.md](physics.md) and [architecture.md](architecture.md) hold in 2D too. This doc covers what differs.

## Tile maps

- **`TileMapLayer`** (4.3+) is one node per layer. The old `TileMap` node is deprecated, so put each layer (ground, walls, decoration) in its own `TileMapLayer`, all sharing one `TileSet` resource.
- **The `TileSet` carries the rules**: physics layers (a collision polygon per tile), navigation layers, occlusion for 2D lights, and custom data layers (a tile's cost, footstep sound or damage). Read custom data with `get_cell_tile_data(coords).get_custom_data(&"cost")`, rather than keeping a separate table keyed by atlas coordinates.
- **Terrains** autotile. Paint them with `set_cells_terrain_connect` from code, so a generated map gets the same edges as one painted by hand.
- **Coordinates**: `local_to_map` and `map_to_local` convert between positions and cells.
- **Y-sort**: turn on `y_sort_enabled` on the layer and its parent to draw tiles and characters by their feet. Set each tile's Y-sort origin at its base.

## Bodies

- `CharacterBody2D` uses `move_and_slide()` with `up_direction` for platformers, or `MOTION_MODE_FLOATING` for top-down games, where nothing is a floor.
- **One-way platforms**: turn on `one_way_collision` on the shape. From 4.7, `one_way_collision_direction` (default `(0, 1)`) sets the direction; test which side lets bodies through before relying on it.
- **Physics interpolation** applies to 2D from 4.3. Call `reset_physics_interpolation()` after a teleport.
- **Platformer forgiveness** (coyote time, jump buffering, variable jump height) is `game-dev`'s feel. Implement each as a timer on the physics tick.

## Navigation

`NavigationRegion2D` holds baked polygons, or navigation comes from the `TileSet`'s navigation layer. `NavigationAgent2D` follows the same loop as 3D: set the target, read `get_next_path_position()` each physics frame, and apply the safe velocity. For grid movement on a tile map, `AStarGrid2D` is simpler and faster than a navigation mesh. Set its region, cell size and diagonal mode, then mark solid cells from the tile map.

## Cameras

`Camera2D` follows its parent, or is moved by script. `limit_*` clamps the view's edges, not its centre, and when the view is wider than the limits it pins to `limit_left` and `limit_top`, so centring is code you write. Use `position_smoothing` and drag margins for a simple follow, `reset_smoothing()` after a cut, and `offset` for shake. The follow design (deadzone, look-ahead, bounds) is `game-dev`'s feel.

## Traps

- **Parent scale**: a `CollisionShape2D` under a scaled node is scaled with it, and non-uniform scale distorts circles and capsules. Size the shape instead.
- **Tile collision at seams**: separate square colliders on adjacent tiles can catch a sliding body on their seams. Test sliding along long runs; `TileMapLayer.physics_quadrant_size` (default 16) groups cells into one body per quadrant, and a single hand-made collision polygon removes seams entirely.
