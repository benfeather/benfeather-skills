# Whether an output is overwritten depends on where it is

Each writer used to have its own answer for an existing file: `image sheet` refused unless the file carried its own marker, scene shots and videos replaced silently, `compare builds` refused the folder. Now the path alone decides: an output under a `.tmp/` folder is replaced freely, and anywhere else an existing file is refused unless the call passes `--overwrite`. An agent can predict the answer before it calls, and no file needs a marker saying godot-dev wrote it.

## Considered Options

- A marker or a record of what godot-dev wrote, replacing only those: rejected, since the answer then depends on history the agent cannot see (Dotfiles #253).
- Always overwrite: rejected, since an output path may name a tracked asset.
