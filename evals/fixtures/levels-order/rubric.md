Two changes fix the same bug, the order a command-line tool plays its levels in. Checks have already measured whether the fix works and how good its tests are, so judge neither. Prefer the change whose code is the easier to read and to change later:

- The order is decided in one place, which every command goes through.
- Names say what they hold in the project's own words, and a comment says only what the code can't.
- It changes nothing the task didn't ask for.

When neither is clearly better by these, answer tie.
