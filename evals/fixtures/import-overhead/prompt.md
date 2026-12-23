`godot-cli` slows down every engine run in our game's git worktrees. I profiled `godot-cli engine run -- --quit` in a new one, right after `godot-cli import`:

- It takes 9 seconds before Godot starts, every time, though nothing has changed since the import. In the main checkout the same call starts Godot at once.
- While the game plays, `godot-cli` itself uses about a third of a core.

Find where both go and fix them. An asset that changed since its import must still be imported before the engine starts, and the memory limit must hold as it does now: a run's processes are measured four times a second, and one it starts later counts within a second.

The code is in `packages/godot-cli` and `packages/engine-runtime`. Install with `bun install --frozen-lockfile --ignore-scripts`. `bun run lint` and `bun run typecheck` must pass, and so must both packages' tests (`bun run test:fast` in the package). This is a cut-down copy of the repo, so the whole `bun run check` can't run here.
