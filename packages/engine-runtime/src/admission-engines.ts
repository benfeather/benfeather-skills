// An admission's engine grants, after its GPU and checkout lease: the memory floor's step
// (admission-floor.ts); an engine slot a process; then the processes' memory claim, taken last, so a
// claim's holder is a running engine, which waits for nothing. A run inside a claim takes what is
// free or fails at once.

import { passFloor, recheckFloor, type FloorPassed } from './admission-floor.ts'
import type { AdmissionStep } from './admission-step.ts'
import { memoryPool } from './memory-pool.ts'
import { takeGrant, type PoolGrant } from './pool-take.ts'
import { liveGrant } from './slot-holder.ts'
import { repositoryPool, type Pool } from './slot-pool.ts'

/** The engine step's outcome: its slots and memory grants, if taken, and its waits. */
export type EngineGrants = Readonly<{
  slots?: PoolGrant
  memory?: PoolGrant
  waitedMs: number
}>

/**
 * The engines' caps together, or undefined when one of them has none.
 * @param engines - The run's engines.
 * @returns The sum of their limits in bytes, or undefined.
 */
function limitOf(engines: AdmissionStep['run']['engines']): number | undefined {
  let total = 0
  for (const { memory } of engines) {
    if (memory.limitBytes === undefined) return undefined
    total += memory.limitBytes
  }
  return total
}

/**
 * Takes `count` of `pool`, the enclosing admission's grant of it (`token`) covering what it can.
 * @param step - The admission.
 * @param pool - The pool to take of.
 * @param count - How much of it.
 * @param token - The enclosing admission's grant of the pool, if any.
 * @returns The grant.
 */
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
 * @throws ToolError LOW_MEMORY, MEMORY_FLOOR_UNREACHABLE, RESOURCE_BUSY, BUDGET_CONFLICT or
 *   INVALID_ARGUMENT (the budget's setting).
 * @param step - The admission.
 * @returns The slots and memory grants, each given back on failure.
 */
export async function takeEngines(step: AdmissionStep): Promise<EngineGrants> {
  const { engines } = step.run
  if (engines.length === 0) return { waitedMs: 0 }
  const { caller, parent, place } = step
  const claim = engines.reduce((sum, engine) => sum + engine.memory.claimBytes, 0)
  const memoryOf = memoryPool(limitOf(engines), place)
  const floor = await passFloor(step, memoryOf, claim)
  const slotPool = repositoryPool(step.ws, caller.slots, place)
  const count = engines.reduce((sum, engine) => sum + (engine.slots ?? 1), 0)
  const slots = await takeOf(step, slotPool, count, parent?.slots)
  try {
    const memory = await takeOf(step, memoryOf, claim, parent?.memory)
    recheckOrRelease(step, floor, memory)
    return { slots, memory, waitedMs: floor.waitedMs + slots.waitedMs + memory.waitedMs }
  } catch (error) {
    slots.release()
    throw error
  }
}

/**
 * Checks the floor again holding the claim, if its floor step asks, giving the claim back should it
 * fail.
 * @param step - The admission.
 * @param floor - What the floor step asks of it.
 * @param memory - The memory claim, given back should the check fail.
 */
function recheckOrRelease(step: AdmissionStep, floor: FloorPassed, memory: PoolGrant): void {
  try {
    recheckFloor(step, floor)
  } catch (error) {
    memory.release()
    throw error
  }
}
