Giving a level another place in the play order means renaming half the folder by hand. Add a command to `levels` that does it:

```sh
levels move FOLDER ID POSITION
```

It puts the level ID at POSITION in the folder's play order, counted from 1, and renames the level files to match. On our two levels, `bun run levels move levels stone-steps 1` leaves `01-stone-steps.json` and `02-first-light.json`, and prints:

```text
02-stone-steps.json -> 01-stone-steps.json
01-first-light.json -> 02-first-light.json
```

- The other levels keep the order they play in now.
- Afterwards the files are numbered from 1 without a gap, all with the same number of digits: two, or as many as the last one needs.
- It prints a line for each file it renamed, in the new play order, or `nothing to move` when every file already has its right name.
- What is in the files doesn't change, and files that aren't levels are left alone.
- It exits with 1 and renames nothing when no level has that ID, when POSITION isn't one of the folder's places (`-1` too), when FOLDER isn't a folder, or when `levels check` refuses it. A wrong number of arguments or a flag gets the usage and exit 2, as for the other commands.

Add the tests that belong with it. Don't reorder our own levels.

Work on your own to the end, as nobody is here to answer questions, and leave the change in the checkout: don't push it or open a pull request.
