# Levels and maps

Building spaces that read, pace and play right. Generated layouts add [procgen.md](procgen.md).

## Metrics first

- **Measured versus chosen**: the player's size, speed and jump are measured from the actual character controller and camera. Corridor widths, cover heights and room sizes are design choices built on those measurements.
- **A metric sheet** lists the collision width and height; standing and crouching eye height; speed and time to cross a room; jump height and reach, both from a standstill and running; cover exposure; and effective weapon or ability range. Each comes with the margin you tested, not just the maximum.
- **Gaps**: the textbook jump equations are only a first guess. Measure under the real collision, acceleration, landing heights and gravity. As a starting point, a gap at about 70% of the measured maximum is comfortable, and one at 95% is an optional challenge.
- **Build a test course** for the metrics: labelled limit pairs (a gap that should just work beside one that should just fail), a first-person and a third-person camera, two players passing in a corridor, and an enemy route.

## Blockout

Build the level from primitives, with real collision, working doors and gates, the key encounters and placeholders. Make it playable from start to finish. Walk it with the real controls, note what to change, and repeat until it works, before any art. Keep the space consistent with its stated structure, and catch violations with automated sweeps (reachability, floor coverage).

## Paths and gating

- The **critical path** is the shortest route that finishes the level. The **golden path** is the route players will probably take. Pace the golden path.
- Optional branches reward the detour, then rejoin through loops or shortcuts so players don't backtrack.
- **Gates** state what they need, and the player can read it. Check reachability over the room, the inventory and the world state together, not just over the map. Keys used up, choices and doors that close behind the player all make a level that is connected on the map unbeatable in play.
- **Signal drops the player can't climb back up** before they take them.

## Wayfinding

From each junction, capture the player's camera view and mark the visible destination, a distinctive landmark, a local clue, the route choices and the way back. Blind-test: players explain where to go without a designer telling them. Look out for long, unbroken combat sightlines, visual noise and hidden hazards, and check each from both ends.

## Pacing

Sustained intensity tires players, and long quiet bores them. Aim for peaks and valleys. Mark the golden path's timeline with approach, build-up, peak, recovery, traversal and optional discovery. Check the real timestamps against it in playtests. A quiet stretch still has decisions in it.

**Teach a mechanic in four steps**: introduce it safely, develop it, add a twist, then test it. Bring in a new mechanic safely before combining it with anything lethal.

## Multiplayer spaces

Sketch the lanes, the cross-connections, chokepoints, access to objectives and sightlines. Time the trip from spawn to each objective. Test players arriving together, flanks, bottlenecks, safe respawns, the team splitting up and players blocking each other. Match each behaviour to its space: a single-file approach reads right in a pipe and wrong in a hall.

## Modular kits

Prototype a few floor, wall, doorway and corner pieces before making variants. Write down:

- the grid increment;
- the pivots;
- the wall thickness;
- how pieces connect, with a snap test for each pair.

Choose the grid from the metrics; no size suits every game. Keep a way to build unique spaces that don't fit the kit. Dressing meshes have collision and bounds too, so check they don't block routes.
