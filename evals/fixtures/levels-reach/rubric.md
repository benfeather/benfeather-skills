Two changes fix the same bug, how a command-line tool finds the bricks a ball can't reach. Checks have already measured whether the fix works and how good its tests are, so judge neither. Prefer the change whose code is the easier to read and to change later:

- The search is one plain algorithm, with nothing left of the one it replaces.
- Names say what they hold in the project's own words, and a comment says only what the code can't.
- It changes nothing the task didn't ask for.

When neither is clearly better by these, answer tie.
