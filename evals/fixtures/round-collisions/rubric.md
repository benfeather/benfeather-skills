Two changes add tests of the same rules, how a ball strikes bricks in a deterministic game core. Checks have already measured which faults the tests catch and how long they take, so judge neither. Prefer the change whose tests are the easier to read and to keep:

- Each test's name states one rule of the game, and its body shows the case that rule decides.
- What the tests share is in one place, and building a case takes a line or two.
- No test repeats what another, or one the repo already had, proves.

When neither is clearly better by these, answer tie.
