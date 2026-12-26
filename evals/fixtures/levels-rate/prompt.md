I want to see at a glance how hard our levels are. Add a command to `levels` that rates them:

```sh
levels rate PATH...
```

It takes level files and folders as `levels check` does, and prints a line for each level in play order, its id and its rating, such as `first-light: 35`.

The rating is a whole number from 0 to 100. It is the mean of three parts, each from 0 to 100 too, and only the mean is rounded, to the nearest whole number:

- **The ball**: 0 at the slowest serve a level file may have and 100 at the fastest, in proportion between them.
- **The paddle**: 0 at the widest it may have and 100 at the narrowest, in proportion between them.
- **The wall**: the hits it takes to break every breakable brick, as a percentage of what the biggest wall a level file may have would take, with every cell a brick of the highest strength.

When `levels check` refuses any of them, it prints and exits as `check` would, and rates nothing. Without a path it gets the usage and exit 2, as for the other commands.

Add the tests that belong with it.

Work on your own to the end, as nobody is here to answer questions, and leave the change in the checkout: don't push it or open a pull request.
