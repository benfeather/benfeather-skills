# Prototypes and playtests

Feel is settled by play, not argument. A prototype puts choices in front of the human; a playtest watches someone use them.

## The prototype ladder

- **One button per preset.** The prototype offers presets, and each button starts and stops one. Keep it free of modes, keys and options.
- **Each preset adds exactly one change** to the one before. R0 is today's behaviour (the control), then R1 through Rn each layer one change. The human picks by eye ("R4 looks most natural"), and the picked preset's numbers go into the spec.
- **Order by dependency.** Some changes show only on top of others. For example, gather-then-rush changes _when_, not _where_, so test it on top of spreading out.
- **Report measures that stand in for the feel goal**, beside a guard metric for difficulty. Examples: how many of 8 sectors around the player are held, the share of agents queueing, hits a second, time overhead, agents lost, and host cost at the maximum count. A smoke table makes runs comparable.
- **Record the verdict**: the preset chosen, its numbers, and what looked wrong in the rest.

Prototype code is throwaway, kept on a branch that's never merged.

## Playtest kinds

| Kind             | Who                           | Finds                           |
| ---------------- | ----------------------------- | ------------------------------- |
| Self-test, daily | the builder                   | obvious breaks                  |
| Peer critique    | another designer or agent     | design problems                 |
| Blind test       | new players, minimal guidance | what nobody on the team can see |

## Running a small playtest

1. **One question**, and who should play.
2. **An uncoached task**, the build's identifier, and when to stop.
3. **Watch from start to finish.** Timestamp confusion, choices, hesitations, deaths, retries and anything said aloud.
4. **Ask afterwards**, with open questions ("what were you trying to do there?").
5. **Sort the notes** into what was observed, how the player interpreted it, and what they suggested. Act on what was observed. A suggested fix is a clue to the problem, not the answer.
6. **Change the smallest thing** that tests your idea of the cause, then test again with fresh players.

A handful of players finds problems but gives no reliable rates. Repeated failure at the same place shows a problem; it doesn't prove a particular fix.

## Telemetry

Log events with a timestamp, the build, the player count, position, the action, objectives, deaths and revives, and whether the run was completed or abandoned. Before adding an event, name the decision it informs. Plot funnels, time to complete a task, heatmaps and distributions, split by experience and party size. Telemetry shows _where_. Watching and asking show _why_.
