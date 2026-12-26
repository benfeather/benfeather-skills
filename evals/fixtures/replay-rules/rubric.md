Two changes let a replay file name the rules its round is played by. Checks have already measured whether that works, so don't judge it. Prefer the change that is the easier to read and to change later:

- Each rule's own number is stated in one place, and naming, checking and playing by a rule don't each keep a list of their own.
- What a round is played by reaches it as one thing with a clear name, not as a row of separate arguments or as an untyped dictionary read all over the simulation.
- Reading and refusing a file is apart from playing a round, and each function does one thing.
- Names say what they hold in the project's own words, a comment says only what the code can't, and the document that defines the format is up to date.
- The tests say what a replay promises, and would stay as they are if one of the game's own numbers were tuned.

When neither is clearly better by these, answer tie.
