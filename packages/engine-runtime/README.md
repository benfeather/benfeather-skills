# engine-runtime

The machine's engine controls, shared by godot-cli and blender-cli so their runs count against one budget: the repository's engine slot pool, the machine's GPU lease, the machine's engine memory, memory limits and their systemd scopes, process control, and detached jobs. It is a workspace package, not a tool: the tools import it as `@benfeather-skills/engine-runtime`, and it is never published on its own.

Each module's doc comments are its contract; this table says where to look.

| Module                                                                                                                                  | What it gives                                                                                                                                                                                                                                                                    |
| --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `slot-pool.ts`, `slots.ts`, `slot-wait.ts`, `pool-take.ts`, `pool-report.ts`                                                            | `repositoryPool`, `poolReport`: the repository's engine slots, keyed by its main checkout, and the waits and holder notices for every pool                                                                                                                                       |
| `pool-remove.ts`                                                                                                                        | `removePool`: removes a throwaway checkout's pool once its runs have ended                                                                                                                                                                                                       |
| `admission.ts` and `admission-*.ts`, `check-run.ts`, `refusal.ts`, `admitted-run.ts`, `local-machine.ts`, `gpu-card.ts`, `keep-held.ts` | `admit`, `runAdmitted`, `localMachine`, `probeCard`: an engine launch's whole admission in one call (GPU, checkout lease, memory floor, slots, memory claim, in that order; `admission-lease.ts` frees the checkout while a run queues), and the `Refusal` every refusal carries |
| `gpu-pool.ts`, `game-open.ts`, `gpu-use.ts`                                                                                             | `gpuPool`: the machine's one GPU lease, sized to the card                                                                                                                                                                                                                        |
| `slot-pool.ts`                                                                                                                          | `memoryPool`: the machine's engine memory, the claims every Godot and Blender process takes                                                                                                                                                                                      |
| `machine-config.ts`                                                                                                                     | `machineLimits`: the machine's limits from its config file, each overridden by its `ENGINE_RUNTIME_*` variable ([Machine config](#machine-config))                                                                                                                               |
| `memory.ts`                                                                                                                             | `memoryLimit`, `memoryScope`, `scopeVerdict`: per-process limits and the systemd scope that backs them                                                                                                                                                                           |
| `memory-floor.ts`, `admission-floor.ts`                                                                                                 | `assertFloorReachable`: the floor of available memory an engine run waits for                                                                                                                                                                                                    |
| `process.ts`                                                                                                                            | `run`, `started`: a process group with a timeout, a log, cancellation and the memory watchdog                                                                                                                                                                                    |
| `git-place.ts`                                                                                                                          | `gitPlace`: a folder's git root, shared git directory and main-checkout copy                                                                                                                                                                                                     |
| `jobs.ts`, `job-store.ts`, `job-worker.ts`                                                                                              | `Job`, `launchWorker`, `settledJob`, `cancelJob`: detached workers whose state lives in the checkout                                                                                                                                                                             |

Nothing removes a repository's pool folder once its checkout is gone: remove abandoned ones (named `<repository>-<12 hex>`) by hand from the state folder while no engines run; the folders named otherwise are shared by every repository.

## State and protocol

The machine's engine state (the pools, admissions, locks and the open game's record) lives in `${XDG_STATE_HOME:-~/.local/state}/engine-runtime/`, or `ENGINE_RUNTIME_STATE_DIR` when set. Every shared record carries `"protocol": 1`. A tool that meets a record of another protocol, or one with none, refuses with `PROTOCOL_MISMATCH`, naming both protocols and the upgrade to run, and never reaps or takes over that record. State from before protocols, under `~/.cache/godot-cli/slots/`, is neither read nor moved: delete it once no older tool runs.

A game's play script marks the game open by writing `playing` in the state folder: `{"protocol": 1, "pid": <its pid>, "identity": "<its start time: on Linux, field 22 of /proc/<pid>/stat>"}`.

## Machine config

The machine's limits live in engine-runtime's own config, `${XDG_CONFIG_HOME:-~/.config}/engine-runtime/config.json`, which every tool on the machine reads. Without the file, each limit takes its default. The file is one JSON object, and every key is optional:

```json
{ "slots": 4, "gpuSlots": 2, "memoryBudgetGB": 24 }
```

| Key              | Variable                          | Default                    | What it sets                                                                                                                                                                           |
| ---------------- | --------------------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `slots`          | `ENGINE_RUNTIME_SLOTS`            | Half the cores, at least 2 | The engine slot pool's size, a whole number of at least 1                                                                                                                              |
| `gpuSlots`       | `ENGINE_RUNTIME_GPU_SLOTS`        | Sized to the card's memory | The GPU lease's size, a whole number of at least 1; `doctor` names it                                                                                                                  |
| `memoryBudgetGB` | `ENGINE_RUNTIME_MEMORY_BUDGET_GB` | RAM less 4 GB              | The engine memory pool in GB, at least 0; 0 turns memory admission off. Every run judges by one budget, so a run whose budget differs from the running claims' fails `BUDGET_CONFLICT` |

A variable set to something overrides its key in the file, for one run or a test. A file that is not one JSON object, a key that is not a limit, or a value of the wrong kind fails `INVALID_ARGUMENT`, naming the file and the key; a bad variable fails the same way, naming the variable. A project's `godot-cli.json` sets none of these.

## Settings

The other settings each tool reads from its environment:

- `ENGINE_RUNTIME_STATE_DIR`: the state folder, `${XDG_STATE_HOME:-~/.local/state}/engine-runtime/` by default.
- `ENGINE_RUNTIME_SLOT_WAIT`: seconds a foreground launch waits for the GPU or a slot without the queue ahead of it moving before `RESOURCE_BUSY` (90 by default; a job waits however long). While that queue moves it keeps its place, up to 5 minutes in all (or the setting, if longer). A launch that could have the GPU only once an open editor closes fails at once instead, in a job too.
- `ENGINE_RUNTIME_PLAYER=1` marks a person's launch, which a game's play script sets: it never waits for agents, and is granted at once whatever the pools hold.

The tools set `ENGINE_RUNTIME_ADMISSION` (an admission) and `ENGINE_RUNTIME_JOB_DIR` (a job's folder) for the processes they start; callers never do.

`bun run test` here runs its tests, among them a Blender-named and a Godot-named run contending for one pool and one lease.
