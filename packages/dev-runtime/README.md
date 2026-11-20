# dev-runtime

The machine's engine controls, shared by godot-dev and blender-dev so their runs count against one budget: the repository's engine slot pool, the machine's GPU lease, memory limits and their systemd scopes, process control, and detached jobs. It is a workspace package, not a tool: the tools import it as `dev-runtime`, and Nix copies it beside each tool that does.

| Module | What it gives |
| --- | --- |
| `slot-pool.ts`, `slots.ts`, `slot-wait.ts`, `slot-deadlock.ts` | `repositoryPool`, `withSlots`, `poolReport`: a pool keyed by the main checkout in `~/.cache/godot-dev/slots/` (`GODOT_DEV_SLOTS_DIR`); a waiter names the holders (pid, operation, job, checkout, since) as it joins the queue, each minute and when they change, and fails `RESOURCE_BUSY` naming them after `GODOT_DEV_SLOT_WAIT` seconds (90 by default, however long inside a job; blank or invalid counts as unset); each pool, the GPU lease's and the engine slots', gets that wait afresh, and a job's launches also write the notices to its `slot-wait` log and mark it waiting (`waiting.slots`, `waiting.gpu`) |
| `gpu-lease.ts`, `gpu-use.ts` | `gpuPool`, `withGpu`, `holdsGpu`: one lease for the card across every tool and repository: two slots, one for a run that makes pictures, both for a timed run (`timed`) |
| `memory.ts` | `memoryLimit`, `memoryScope`, `assertMemoryRoom`: per-process limits, the systemd scope that backs them, and the floor under which runs don't start |
| `process.ts` | `run`: a process group with a timeout, a log, cancellation, the memory watchdog and peak-usage reporting |
| `jobs.ts`, `job-store.ts`, `job-worker.ts` | `Job`, `launchWorker`, `settledJob`, `cancelJob`: detached workers whose state lives in the checkout |

The variables keep their godot-dev names (`GODOT_DEV_SLOTS`, `GODOT_DEV_SLOTS_HELD`, `GODOT_DEV_GPU_HELD`, `GODOT_DEV_JOB_DIR`), so a godot-dev built before the split shares the same pool and lease.

`bun run test` here runs its tests, among them a Blender-named and a Godot-named run contending for one pool and one lease.
