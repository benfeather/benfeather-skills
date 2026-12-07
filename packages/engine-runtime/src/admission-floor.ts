// An admission's memory floor step, before its engine grants: a root run waits out a dip under the
// floor holding nothing, and checks it again once its grants are held. Inside an enclosing claim
// nothing waits: a run the claim wholly covers starts no memory of its own, so skips the floor; one
// that needs more checks it at once, its refusal naming the claim it outgrew.

import type { AdmissionStep } from './admission-step.ts'
import { assertMemoryRoom, floorWaitMs, waitOutFloor } from './memory-floor.ts'
import { gib, gigabytes } from './memory.ts'
import { holderOf, refusalError } from './refusal.ts'
import { liveGrant, type SlotHolder } from './slot-holder.ts'
import type { Pool } from './slot-pool.ts'
import { sayNote } from './slots.ts'

/** How a run meets the floor: it waited `waitedMs` for it, and whether it checks it again held. */
export type FloorPassed = Readonly<{ waitedMs: number; recheck: boolean }>

/**
 * Waits out a dip under the memory floor, bounded, holding nothing.
 * @param step - The admission.
 * @returns How long it waited, in milliseconds.
 */
function waitForFloor(step: AdmissionStep): Promise<number> {
  const { caller, request } = step
  return waitOutFloor(
    caller.floor,
    {
      job: request.job,
      operation: request.operation,
      waitMs: floorWaitMs(request.waitMs),
      signal: request.signal,
      say: (notice) => {
        sayNote(caller.env, notice)
      },
    },
    caller.machine.memory,
  )
}

/**
 * Fails LOW_MEMORY when the machine is under the floor now, naming the claim `run` outgrew.
 * @param step - The admission.
 * @param parent - The enclosing claim's holder.
 * @param claimBytes - What the run claims.
 */
function checkInsideClaim(step: AdmissionStep, parent: SlotHolder, claimBytes: number): void {
  const { caller, request } = step
  const { floor } = caller
  const available = caller.machine.memory.available()
  if (available >= floor.floorGB * gib) return
  const { operation } = request
  const instead = `Run ${operation} on its own, outside ${parent.operation}, where it waits for memory to free; or give ${parent.operation} a claim that covers it.`
  throw refusalError(
    'LOW_MEMORY',
    `${operation} needs ${gigabytes(claimBytes)} GB of engine memory, more than the ${gigabytes(parent.covers)} GB claim of ${parent.operation} it runs inside, and the machine has ${gigabytes(available)} GB available, under the ${floor.floorGB} GB floor (${floor.setting}); inside a claim nothing waits. ${instead}`,
    {
      refused: `${operation}'s start beyond ${parent.operation}'s memory claim, under the ${floor.floorGB} GB memory floor`,
      heldBy: [holderOf(parent)],
      instead,
    },
    {
      legacy: { availableGB: gigabytes(available), floorGB: floor.floorGB },
      retryable: true,
    },
  )
}

/**
 * The floor step of a run claiming `claimBytes` of memory pool `pool`: none for a run its enclosing
 * claim covers whole; a check at once inside a claim it outgrows; else a bounded wait, the floor
 * checked again once its grants are held.
 *
 * @throws ToolError LOW_MEMORY, retryable; MEMORY_FLOOR_UNREACHABLE.
 * @param step - The admission.
 * @param pool - The memory pool.
 * @param claimBytes - What the run claims.
 * @returns What it waited, and whether to check again once its grants are held.
 */
export async function passFloor(
  step: AdmissionStep,
  pool: Pick<Pool, 'directory'>,
  claimBytes: number,
): Promise<FloorPassed> {
  const parent = liveGrant(pool.directory, step.parent?.memory)
  if (parent === undefined) return { waitedMs: await waitForFloor(step), recheck: true }
  if (claimBytes > parent.covers) checkInsideClaim(step, parent, claimBytes)
  return { waitedMs: 0, recheck: false }
}

/**
 * Checks the floor again holding the run's grants, for a run whose floor step asks it.
 * @param step - The admission.
 * @param passed - What its floor step asked.
 */
export function recheckFloor(step: AdmissionStep, passed: FloorPassed): void {
  if (passed.recheck) assertMemoryRoom(step.caller.floor, step.caller.machine.memory)
}
