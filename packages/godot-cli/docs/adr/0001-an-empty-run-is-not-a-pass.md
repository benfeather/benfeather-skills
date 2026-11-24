# An empty run is not a pass

A run in which no case ran used to report success in most operations, so an agent reading `PASS` could not tell a checked change from a run that checked nothing (a sweep of 0 cases reported success, Dotfiles #262). A verdict now has three outcomes: passed, failed and nothing ran. Nothing ran fails the operation when the caller named what to run, and succeeds, saying so and why, only when a selection by change set (`--since`, `--changed`) reaches nothing.

## Considered Options

- Keep exit 0 with a warning line: rejected, since agents and `merge` read the exit status and the first line, not warnings.
- Always fail an empty run: rejected, since a docs-only branch legitimately reaches no tests and must still land.
