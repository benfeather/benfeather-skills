# Systems

Loops, resources, progression, balance and randomness.

## Loops

Write each loop as: the action the player repeats → its immediate feedback → the changed state → the next decision. Link the short loop (seconds) to the longer ones (a run, a session, mastery). For each loop, record:

- how often it repeats;
- how the player enters and leaves it;
- the choice it offers;
- what stalls it.

A loop without a real choice is a chore.

## Feedback loops

- A **reinforcing** loop amplifies an advantage: wealth buys more wealth. It ends games and widens gaps.
- A **balancing** loop pulls toward the middle, through catch-up help, costs that rise, or targeting the leader. It prolongs games and can feel like punishment for doing well.
- For each loop in the game, name its kind. Decide where a runaway is wanted (closing out a won game) and where it isn't. If an ending is inevitable, shorten it.

## Economies

Model each resource as a flow:

- the stock and its cap, and the starting amount;
- **sources** (faucets) and **sinks** (drains), with their rates;
- conversions between resources, and the rules that turn each one on;
- the failure state when it runs dry.

Work out the net flow per minute for a typical player, a hoarder and a spender. Check for starving (no way back from zero), hoarding (nothing worth spending on) and runaway compounding (savings or interest). Compare competing uses of a scarce resource by their return and what each one costs you in the alternative. Sum-of-damage and similar estimates ignore timing, targeting and overlap: treat them as a bound, and simulate or play to confirm.

## Progression and balance

- **Lay progression out in a spreadsheet**: the cost of each level, expected income per minute, total cost so far, time to the next unlock, and the player's power against the content's difficulty. Chart early, middle and late game, and the worst-case player as well as the average.
- **Ordered versus cyclic**: say which choices are meant to be strictly better (A > B > C, ordered by cost) and which counter each other (A beats B, B beats C, C beats A). Run the match-ups, and watch for dominated choices that nobody should ever pick.
- **Model capacity against demand** over the time it's under pressure. Count contention and concurrency, and compare the two curves as they grow, rather than tuning each number alone.
- **Cadence**: at a constant rate with the first event at time zero, n events take `(n-1)/rate`, not `n/rate`.

## Emergence

For interacting mechanics, list the pairwise and three-way interactions, ways to exploit one resource against another, edge states and the incentives each creates. Log the strategies players actually use, and decide for each whether to embrace it, limit it or teach it.

## Randomness

- **Seed every generator**: [procgen.md](procgen.md#reproducibility).
- **Control streaks** with a shuffled bag (draw without replacement) or a pity counter. Independent rolls guarantee nothing over a short run, and players read a streak as unfair.
- **Determinism**: a fixed timestep with seeded RNGs and recorded, ordered inputs reproduces a run on one machine. Test it by comparing state hashes at fixed ticks. Cap how many fixed steps a slow frame may catch up on, accepting slow motion under load, or one slow frame snowballs (the spiral of death). Across machines and platforms, floating point and execution order break it, so lockstep networking needs more than this.
