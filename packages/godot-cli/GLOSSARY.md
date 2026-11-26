# godot-dev

The command-line tool agents use to drive Godot in a project's checkout: it runs the engine, the checks and the tests, and reports what happened in a form an agent can act on.

## Language

### Running

**Operation**: One thing godot-dev does when called, named on the command line (`scenario run`, `test`, `image sheet`). _Avoid_: command, subcommand, task

**Extension**: A set of operations a project adds to godot-dev for itself. _Avoid_: plugin, add-on (Godot's own word for editor add-ons)

**Checkout**: One working copy of a project: the main checkout or a git worktree of it. _Avoid_: workspace, repo, clone

### Changes

**Change set**: The paths that differ between two states of a checkout, each with how it differs (added, modified, deleted, renamed) and whether Godot can load it. _Avoid_: diff, changed files, dirty files

**Reach**: What a change set can affect: the tests, scenarios and checks whose result could differ because of it. _Avoid_: affected, impacted, selection

### Results

**Case**: One thing a run checks and gives its own pass or fail: a test function, a scenario run, a sweep point, a gate step. _Avoid_: item, entry, check (a check is an operation)

**Verdict**: A run's outcome over its cases: passed, failed, or nothing ran. _Avoid_: result (the whole reply an operation gives), status, outcome

**Empty run**: A run in which no case ran. Its verdict is nothing ran, never passed. _Avoid_: vacuous pass, skipped run, no-op

**Run-wide problem**: What fails a run as a whole rather than one case: a hang, a leak at exit, a bad exit. The verdict names it beside the counted cases (`1 of 2 tests passed; FAIL exit: hung`) and never counts it as one. _Avoid_: exit case

**Output**: A file or folder an operation writes at a path the caller chose or can read back. _Avoid_: artifact (a job's kept file), result file

**Spill**: The files an operation changed beyond the outputs it was asked to write, such as resources the editor resaved alongside a scene. _Avoid_: side effects, collateral changes

### Sharing the machine

**Admission**: Everything an engine launch must hold before its process starts: its turn on the GPU, the checkout lease, an engine slot and a memory claim. _Avoid_: acquisition, locking, scheduling

**Grant**: One held part of an admission, which a launch started inside it inherits rather than takes again. _Avoid_: lock, token, permit
