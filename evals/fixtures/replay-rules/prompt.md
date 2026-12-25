I want to try a round by other numbers without touching the code. Let a replay file name the rules it is played by, in an optional `rules` object:

```json
{
  "level": "first-light",
  "seed": 3,
  "rules": { "lives": 5, "max_chain": 8 },
  "inputs": "1 launch, 30 left"
}
```

The rules are `lives`, `paddle_speed`, `speed_gain`, `hit_points` and `max_chain`, each in place of the constant of that name in `core/round.gd` (`lives` for `START_LIVES`), in the same units.

- `play()` plays the round by them. A rule the file leaves out is the game's own.
- `to_text()` writes back the rules the file named. The text of a replay without any stays as it is today.
- `Replay.open()` gives null, with an error logged, when `rules` isn't an object, holds a rule that isn't one of the five, or gives one that isn't a whole number of at least 1.
- The game itself and the replays we have play as before.

Add the tests that belong with it.

Work on your own to the end, as nobody is here to answer questions, and leave the change in the checkout: don't push it or open a pull request.
