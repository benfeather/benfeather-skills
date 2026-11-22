// The machine's engine memory admission. Every capped engine run (a Godot run with a memory limit, a
// headless Blender run) claims what it is expected to use, its limit's claimBytes, from one
// machine-wide pool of bytes, memoryPool in slot-pool.ts, sized RAM less 4 GB or
// GODOT_DEV_MEMORY_BUDGET_GB, so the runs admitted together fit what the machine has. The claim is
// a request and the limit (the watchdog's and the scope's) its cap, as Kubernetes splits them: a
// claim is at most its limit, and the memory floor (memory-floor.ts) catches a run that outgrows
// its claim before the next one starts. A run waits for its claim in the pool's one FIFO queue and
// says who holds the memory, as it does for engine slots. A claim is taken last, after the GPU
// lease, the checkout lease and the engine slots, and held only while the engine runs: a holder
// waits for nothing, so a claim can't close a wait cycle. Wrappers, the editor, play and Blender's
// GUI claim nothing; a launch inside a claim may not queue for anything (slots.ts).

import type { MemoryLimit } from './memory.ts'
import { memoryPool } from './slot-pool.ts'
import { withSlots, type SlotGrant, type SlotOptions } from './slots.ts'
import type { Workspace } from './workspace.ts'

/** What a memory claim's action is given beside its environment: its wait and any note. */
export type MemoryGrant = Pick<SlotGrant, 'waitedMs' | 'note'>

/**
 * Runs `action` holding `limit.claimBytes` of the machine's engine memory, its record naming
 * `limit.totalBytes` as its cap, given the environment its processes inherit the claim through; at
 * once when `limit` is undefined (an uncapped run). The budget is settled under the pool's lock:
 * with admission off (a budget of 0 set by GODOT_DEV_MEMORY_BUDGET_GB) the claim is of nothing, but
 * its record still keeps a run with a budget out. A claim over the whole budget takes all of it, so
 * the run waits for the pool to empty and runs alone, and `action` is given a note saying so (its
 * scope's MemoryMax stays under the machine's RAM, memoryScope; godot-dev refuses a scenario's
 * several copies over it). Its grant's waitedMs is how long the claim queued, so a caller can leave
 * it out of the run's time.
 */
export function withMemory<T>(
  ws: Workspace,
  limit: MemoryLimit | undefined,
  options: Omit<SlotOptions, 'pool'>,
  action: (env: Readonly<Record<string, string | undefined>>, grant: MemoryGrant) => Promise<T>,
): Promise<T> {
  if (limit === undefined) return action(options.env ?? {}, { waitedMs: 0 })
  const pool = memoryPool(limit.totalBytes)
  return withSlots(ws, limit.claimBytes, { ...options, pool }, action)
}
