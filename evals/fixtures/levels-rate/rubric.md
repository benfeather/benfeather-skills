Two changes add the same command, `levels rate`. Checks have already measured whether it works, so don't judge that. Prefer the change that is the easier to read and to change later:

- Each fact about the level format (the ranges, the size of the grid, the strengths) is stated in one place, and the rating reads it from there.
- Working out the rating is apart from reading files and printing, and each function does one thing.
- Names say what they hold in the project's own words, and a comment says only what the code can't.
- The tests say what a rating promises, and would stay as they are if a limit of the format were tuned.
- It adds nothing the task didn't ask for, and it brings the documents that list the commands up to date.

When neither is clearly better by these, answer tie.
