# AI behaviour

How non-player characters decide and act. Pick the machinery for the behaviour the player should read, and design telegraphs and counterplay before adding sophistication.

## Layers

Keep three layers apart: **deciding** (what to do), **routing** (the path), and **steering** (local movement and avoidance). Agents follow the route's waypoints and don't steer straight at the target. Recompute a route when something meaningful changes or on a timer, not every frame.

## Choosing the decision machinery

| Use                                        | When                                                                      |
| ------------------------------------------ | ------------------------------------------------------------------------- |
| A state machine (hierarchical if it grows) | a handful of clear modes with explicit transitions                        |
| A behaviour tree                           | priorities in order, with interrupts and actions reused across characters |
| Utility scoring                            | weighing several competing actions on graded context                      |
| GOAP (planning)                            | goals reached by chaining reusable actions with preconditions and effects |

Mix them where choosing and doing need different tools, for example a utility scorer that picks the approach beside a state machine that runs it. Whatever you choose, each decision can be inspected, interrupted and debugged.

## Utility scoring

- **Normalise each factor to 0–1 through a response curve chosen for its intent**: linear for proportional, quadratic or exponential to emphasise the extremes, sigmoid or smoothstep for a soft threshold, inverted to flip what's desirable.
- **Combining**: a product lets any single factor veto with 0, but shrinks as factors are added. Compensate for the count, or use a weighted sum.
- **Treat availability as a hard filter**, not a score. A scorer that takes the highest score picks a zero-scoring action when nothing else is left. Softmax gives zero scores a chance.
- **Add inertia** (a bonus for the current action) to stop flip-flopping, and show the scores in a debug overlay.

## Behaviour trees

- A **memory** sequence resumes its running child and doesn't recheck earlier guards. Use reactive guards, or have the action fail when its input stops being valid.
- An interrupted branch must not reset a persistent cooldown.
- A parallel node keeps the results of finished children and cancels the ones still running when its policy resolves.
- Reset a node's state when it's reused, or it completes instantly the second time.
- **Tick rate**: start deciding at 5 to 15 Hz, staggered across agents, and tune; cache expensive perception.

## Pathfinding

- **A\***: check for the goal when a node is popped from the queue, and update routes that get cheaper. Match the heuristic to the movement: Manhattan for 4-way, octile for 8-way with diagonals costing √2, Chebyshev when diagonals cost the same. Scale it to the minimum step cost. Forbid diagonals through corners when the geometry requires it.
- **Many agents, one destination**: a single reverse Dijkstra flow field serves them all. Budget a fixed number of searches per frame.
- **Crowds**: identical queries make a single-file queue, and avoidance doesn't spread agents out. Give each agent its own approach point or lane.

## Readability and fairness

- **Telegraph every threat**: a wind-up, a sound from the threat's own position, a pose. Test that the telegraph really predicts the danger.
- **Believable, not perfect**: limited knowledge, simulated aim and reaction time, and decisions that are consistent and predictable.
- **Log a reason with every transition** ("flee: health < 25%"), shown in a debug view.
- **Test** for flip-flopping, unreachable goals, states that can't be interrupted, and stuck agents.

## Directors

A director paces encounters. In Left 4 Dead it tracks each survivor's intensity, which rises with damage, being downed and nearby kills, and decays when out of combat. It follows the highest of them through these phases:

1. build up;
2. hold the peak for 3 to 5 s;
3. fade;
4. relax for 30 to 45 s, or until the team makes progress.

Its mobs come every 90 to 180 s on Normal, and 75% of them from behind. Those are that game's numbers. The pattern is structured unpredictability: random choices made within limits of navigation, visibility and team flow. Expose the director's seed, state, timers and reasons for debugging and replay.
