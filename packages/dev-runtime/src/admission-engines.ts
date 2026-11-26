// An admission's engine grants, after its GPU and checkout lease: the memory floor's wait, holding
// nothing; an engine slot a process; then the processes' memory claim, taken last, so a claim's
// holder is a running engine, which waits for nothing. A run inside a claim takes what is free or
// fails at once. A run that never queues (play) takes both at once, over the pools' size if need
// be, and waits for no floor.

import type { AdmissionStep } from './admission-step.ts'
import { assertMemoryRoom, floorWaitMs, waitOutFloor } from './memory-floor.ts'
import { takeGrant, type PoolGrant } from './pool-take.ts'
import { liveGrant } from './slot-holder.ts'
import { memoryPool, repositoryPool, type Pool } from './slot-pool.ts'
import { sayNote } from './slots.ts'

/** The engine step's outcome: its slots and memory grants, if taken, and its waits. */
export type EngineGrants = Readonly<{
  slots: PoolGrant | undefined
  memory: PoolGrant | undefined
  waitedMs: number
}>

/** The engines' caps together, or undefined when one of them has none. */
function limitOf(engines: AdmissionStep['run']['engines']): number | undefined {
  let total = 0
  for (const { memory } of engines) {
    if (memory.limitBytes === undefined) return undefined
    total += memory.limitBytes
  }
  return total
}

/** Waits out a dip under the memory floor, bounded, holding nothing; not at all inside a claim. */
function waitForFloor(step: AdmissionStep): Promise<number> {
  const { caller, request } = step
  return waitOutFloor(
    caller.floor,
    {
      job: request.job,
      operation: request.operation,
      waitMs: request.inClaim ? 0 : floorWaitMs(request.waitMs),
      signal: request.signal,
      say: (notice) => {
        sayNote(caller.env, notice)
      },
    },
    caller.machine.memory,
  )
}

/** Takes `count` of `pool`, the enclosing admission's grant of it (`token`) covering what it can. */
const takeOf = (
  step: AdmissionStep,
  pool: Pool,
  count: number,
  token: string | undefined,
): Promise<PoolGrant> =>
  takeGrant(step.ws, { ...step.request, pool, count, parent: liveGrant(pool.directory, token) })

/**
 * The engine slots and memory claim of a run's processes: none for a run that starts none. Under
 * the floor it waits first, then checks the floor again once both are held.
 *
 * @throws ToolError LOW_MEMORY, MEMORY_FLOOR_UNREACHABLE, RESOURCE_BUSY, SLOTS_DEADLOCK,
 *   BUDGET_CONFLICT or INVALID_ARGUMENT (the budget's setting).
 */
export async function takeEngines(step: AdmissionStep): Promise<EngineGrants> {
  const { engines } = step.run
  if (engines.length === 0) return { slots: undefined, memory: undefined, waitedMs: 0 }
  const { caller, parent, place, request } = step
  const claim = engines.reduce((sum, engine) => sum + engine.memory.claimBytes, 0)
  const memoryOf = memoryPool(limitOf(engines), place)
  const floorMs = request.never ? 0 : await waitForFloor(step)
  const slotPool = repositoryPool(step.ws, caller.slots, place)
  const count = engines.reduce((sum, engine) => sum + (engine.slots ?? 1), 0)
  const slots = await takeOf(step, slotPool, count, parent?.slots)
  try {
    const memory = await takeOf(step, memoryOf, claim, parent?.memory)
    if (!request.never) assertMemoryRoomOrRelease(step, memory)
    return { slots, memory, waitedMs: floorMs + slots.waitedMs + memory.waitedMs }
  } catch (error) {
    slots.release()
    throw error
  }
}

/** Checks the floor again holding the claim, giving the claim back should it fail. */
function assertMemoryRoomOrRelease(step: AdmissionStep, memory: PoolGrant): void {
  try {
    assertMemoryRoom(step.caller.floor, step.caller.machine.memory)
  } catch (error) {
    memory.release()
    throw error
  }
}
