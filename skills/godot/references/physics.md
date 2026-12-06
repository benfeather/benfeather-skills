# Physics and navigation

3D bodies, queries and navigation. The 2D versions are in [2d-world.md](2d-world.md).

## The engine

- **Find out which engine the project runs**: read `physics/3d/physics_engine` in `project.godot`. Projects created on 4.6+ select Jolt, while older projects keep their choice. A missing line or the value `DEFAULT` means GodotPhysics3D, not Jolt, so set it explicitly. The two engines differ in contacts, joints and queries, so name the engine when reporting physics behaviour.
- **Jolt settings** live under `physics/jolt_physics_3d/`, not the old extension's `physics/jolt_3d/`, and some keys changed (`collisions/use_shape_margins` became `collisions/collision_margin_fraction`). Solver quality is `simulation/velocity_steps` and `position_steps`.

## Bodies

- **Pick the body by who moves it.** A `CharacterBody3D` is moved by code (`move_and_slide`). A `RigidBody3D` is moved by the solver. An `AnimatableBody3D` is a moving platform that pushes others. A `StaticBody3D` doesn't move.
- **Push rigid bodies with forces and impulses**, or set their state in `_integrate_forces`. Setting `position` fights the solver.
- **Contact signals** on a `RigidBody3D` need both `contact_monitor` on and `max_contacts_reported` above 0.
- **Scale**: keep physics nodes at uniform scale 1. Size the shape itself instead, since non-uniform scale distorts collision.
- **Mass ratios** between touching bodies make stacks and joints unstable; start from at most about 10:1 and test.
- **Fast objects tunnel** through thin geometry. In order of preference: a ray or shape cast along the motion (best for bullets), continuous collision detection on the body, thicker colliders, or a higher tick rate. Each costs more than the last.

## Layers and masks

A body's **layer** says what it is, and its **mask** says what it detects. A collision is reported to a body whose mask includes the other's layer. Name the layers in Project Settings (`layer_names/3d_physics`), and refer to them by name in code through a constants script.

An `Area3D`'s `monitoring` lets it detect others, and `monitorable` lets others detect it.

## Queries

- Use space-state queries (`get_world_3d().direct_space_state`) only inside `_physics_process`. Use `PhysicsRayQueryParameters3D` for rays, and `PhysicsShapeQueryParameters3D` (a shape plus a transform) for overlaps and sweeps.
- **Exclude the caster** by passing its RID in `exclude`. Set the mask and `collide_with_areas` deliberately, and decide whether a ray that starts inside a collider should hit it (`hit_from_inside`).
- **Screen picking**: `Camera3D.project_ray_origin()` and `project_ray_normal()` give the ray, and `unproject_position()` maps a world point to the screen.

## Physics interpolation

With `physics/common/physics_interpolation` on (3D, 4.4+), rendered transforms are smoothed between physics ticks. This adds up to one tick of display latency. After a teleport, call `reset_physics_interpolation()`, or the body visibly slides to its new place. A camera following an interpolated body is either interpolated itself, or reads the body's `get_global_transform_interpolated()` in `_process`.

## Navigation

- **Set `target_position`**, then each physics frame read `get_next_path_position()` once and move toward it, until `is_navigation_finished()`. Avoidance gives a safe velocity through `velocity_computed`, which the body then applies.
- **A map that hasn't synced yet** returns empty paths. Check `NavigationServer3D.map_get_iteration_id(map) != 0` before querying, and cap any loop that waits on it by a frame count, because it may never advance (for example, when there are no regions).
- **Path costs** (4.7) are per region and per link, with navigation layers as query filters. There are no per-agent costs. For per-type costs, twin the links on separate navigation layers and filter each agent type's queries.
- **Crowds**: avoidance slows agents down but never spreads them out, so agents sharing one path query queue single file. Give each its own approach point or lane (`game-dev`'s AI doc).
- **Baking generated levels**: bake the navigation mesh after the geometry is built, then check that dressing meshes' bounding boxes haven't blocked links.

## Traps

- **Bodies added this frame** don't block ray casts yet. Wait two physics frames, or call `force_raycast_update()` after moving a `RayCast3D`.
- **`NavigationAgent3D`** stops once inside `target_desired_distance`, so it never walks to a target closer than that.
- **A `NavigationAgent3D` on a ramp** can stall with zero velocity and an unfinished path (4.7, unresolved).
- **Jolt ray casts** return `face_index` as -1 unless `physics/jolt_physics_3d/queries/enable_ray_cast_face_index` is on, which costs about 25% more memory on `ConcavePolygonShape3D`. Contacts between kinematic and static bodies aren't reported unless `physics/jolt_physics_3d/simulation/generate_all_kinematic_contacts` is on.
- **Generated floors**: a mesher (surface nets, marching cubes) can't mesh a layer thinner than one grid cell, which leaves holes in both the floor and its collision. Sweep collision rays over every walkable cell ([verify.md](verify.md)).
