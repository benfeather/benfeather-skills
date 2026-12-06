# Procedural generation

Generated layouts, terrain and placement.

## Reproducibility

- **Seed everything** through generators passed in explicitly. A seed and the generator's version together name a layout. Store both with a save, and feed inputs in a stable order.
- Changing the generator or the RNG algorithm invalidates old seeds, so version the generator and keep old versions where saves depend on them.
- Ship named seeds for review and bug reports: "seed 4411 at v3 has the stuck corridor".

## Choosing a topology

| Want                                   | Method                                                                                     |
| -------------------------------------- | ------------------------------------------------------------------------------------------ |
| Rooms with loops                       | room centres joined by a minimum spanning tree, plus a few extra edges                     |
| A structured, connected building       | BSP: split recursively, then link siblings                                                 |
| Caves                                  | a random walk, or cellular automata                                                        |
| Local adjacency rules (tiles that fit) | wave function collapse (WFC). It guarantees local fit, not that the level can be finished. |
| Natural terrain                        | layered noise with redistribution                                                          |

## Techniques

- **Noise**: normalise the octaves' amplitudes so they sum to 1. Shape the result with redistribution (powers, ridges, terraces). Use separate, uncorrelated fields for separate jobs (height, moisture, biome). Noise sampled on a torus tiles on both axes.
- **Placement**: Poisson-disc sampling gives a guaranteed minimum spacing. A jittered grid doesn't, unless the jitter is limited.
- **WFC**: make adjacency rules symmetric (if A allows B on its right, B allows A on its left). Collapse the fixed cells first (borders, entrances) and propagate before choosing. Cap the restarts or backtracking.
- **Bound every loop**: cap random walks and placement retries with an attempt limit. A target bigger than the space can hold never finishes.

## Validation

- **Check the output, don't trust the method.** Check reachability from the start to every required point, that critical items exist, minimum clearances, and that every walkable cell has floor beneath it.
- **Sweep seeds**: run the checks over 20 to 40 seeds (or thousands in CI), because one seed hides layout faults. Count failures per check and keep the failing seeds as regression cases.
- **Generated geometry** has the same metrics as built levels ([levels.md](levels.md)). A mesher can't make a layer thinner than one cell, so leave margins and include a guaranteed floor slab under the walkable layer.
- **Dressing** (props placed after the layout) can block routes. Use real bounding boxes, and count the routes before and after dressing.
