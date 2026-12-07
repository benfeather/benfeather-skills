// Why a job waits, for job lists and wait timeouts: the engine slots, GPU lease, engine memory or
// memory floor a launch of it waits for, and who holds them.

import { describeHolders } from './describe-holders.ts'
import { gpuPool } from './gpu-pool.ts'
import type { FloorWaiting } from './job-store.ts'
import { availableBytes, gigabytes } from './memory.ts'
import { poolStatus } from './pool-status.ts'
import { memoryPool } from './memory-pool.ts'
import type { Pool } from './slot-pool.ts'
import type { Workspace } from './workspace.ts'

/**
 * What a pool's live holders and waiters are, for a message: `X hold (3 of 8 held, ...)`.
 * @param ws - The checkout, against which holders' checkouts are named.
 * @param given - The pool.
 * @returns The text.
 */
function describeHeld(ws: Workspace, given: Pool): string {
  const pool = poolStatus(given)
  return `${describeHolders(
    ws,
    pool.holders.filter((h) => h.stale !== true),
    given,
  )} hold (${given.amount(pool.held)} of ${given.amount(pool.size)} held, ${pool.waiting.length} launches queued)`
}

/**
 * Why a job waits, for a message: `waiting since T for 3 engine slots, which X hold (pool of 8)`,
 * and for the GPU lease or engine memory, which Y hold, or the memory floor, while a launch of it
 * waits for that.
 * @param ws - The checkout, against which holders' checkouts are named.
 * @param given - The engine slots' pool.
 * @param waiting - What the job waits for, and since when.
 * @returns The text.
 */
export function describeWait(
  ws: Workspace,
  given: Pool,
  waiting: Readonly<{
    slots: number
    since: string
    gpu?: boolean | undefined
    memory?: number | undefined
    floor?: Readonly<FloorWaiting> | undefined
  }>,
): string {
  const memory = memoryPool()
  const parts = [
    ...(waiting.slots > 0
      ? [
          `${waiting.slots} engine slot${waiting.slots === 1 ? '' : 's'}, which ${describeHeld(ws, given)}`,
        ]
      : []),
    ...(waiting.gpu === true ? [`the GPU lease, which ${describeHeld(ws, gpuPool())}`] : []),
    ...(waiting.memory !== undefined && waiting.memory > 0
      ? [`${memory.amount(waiting.memory)} of engine memory, which ${describeHeld(ws, memory)}`]
      : []),
    ...(waiting.floor === undefined
      ? []
      : [
          `the ${waiting.floor.floorGB} GB of available memory an engine run needs to start (${waiting.floor.setting}), with ${waiting.floor.availableGB ?? gigabytes(availableBytes())} GB available`,
        ]),
  ]
  return `waiting since ${waiting.since} for ${parts.join(', and for ')}`
}
