// The machine's engine memory pool (memory-lease.ts): its slots are bytes, and it is judged by one
// budget, the machine's memoryBudgetGB limit or its RAM less a reserve, that every launch shares.

import { totalmem } from 'node:os'
import { join } from 'node:path'

import { limitSetting, type MachineLimits } from './machine-config.ts'
import { gigabytes, gib, memoryReserveBytes as reserveBytes } from './memory.ts'
import type { OwnBudget } from './pool-budget.ts'
import { readRecords } from './read-records.ts'
import { here, type Pool, type PoolPlace } from './slot-pool.ts'

/**
 * An amount of memory for messages: `24 GB`.
 * @param bytes - The memory.
 * @returns The text.
 */
const memoryAmount = (bytes: number): string => `${gigabytes(bytes)} GB`

/**
 * The memory pool's budget in bytes as this process sets it: the machine's memoryBudgetGB limit (0
 * turns admission off), else RAM less 4 GB; 0 usable bytes on a host with no more RAM than the
 * reserve, so every capped run there takes all of it and runs alone.
 * @param limits - The machine's limits.
 * @returns The budget, its source and whether the limit forces it.
 */
function ownBudget(limits: MachineLimits): OwnBudget {
  const forced = limits.memoryBudgetGB
  if (forced?.value === 0)
    return {
      size: 0,
      source: `${forced.source} is 0, memory admission off`,
      off: true,
      forced: true,
    }
  if (forced !== undefined)
    return { size: Math.round(forced.value * gib), source: forced.source, forced: true }
  const ram = totalmem()
  return {
    size: Math.max(0, ram - reserveBytes),
    source:
      ram <= reserveBytes
        ? `${memoryAmount(ram)} of RAM, no more than the ${memoryAmount(reserveBytes)} reserve, so every capped run runs alone (${limitSetting('memoryBudgetGB')} sets a budget)`
        : `${memoryAmount(ram)} of RAM less ${memoryAmount(reserveBytes)}`,
    forced: false,
  }
}

/**
 * The budget the memory pool is judged by, for reports: its live holders' and waiters' while it has
 * any, unless this process sets its own, else its own. Admission settles it again under the lock.
 * @param directory - The pool's folder.
 * @param own - This process's own budget.
 * @returns The size and its source.
 */
function memoryBudget(directory: string, own: OwnBudget): { size: number; source: string } {
  if (own.forced) return own
  const active = [
    ...readRecords(join(directory, 'holders')),
    ...readRecords(join(directory, 'waiting')),
  ].find((r) => r.stale !== true && r.budget !== undefined)?.budget
  return active ?? own
}

/**
 * The machine's engine memory, which every repository and tool shares (memory-lease.ts): its slots
 * are bytes, and a capped engine run claims what it is expected to use of them while it runs, its
 * record carrying its cap, `limitBytes`, beside. Every launch judges it by one size and only the
 * first in its queue is admitted.
 * @param limitBytes - The launch's cap, for its wait's message.
 * @param place - The pools folder and the machine's limits, which size the pool.
 * @returns The pool.
 */
export function memoryPool(limitBytes?: number, place: PoolPlace = here()): Pool {
  const directory = join(place.root, 'memory')
  const own = ownBudget(place.limits)
  const { size, source } = memoryBudget(directory, own)
  return {
    directory,
    size,
    source,
    wanted: (bytes) =>
      `${memoryAmount(bytes)} of the machine's ${memoryAmount(size)} engine memory${limitBytes === undefined ? '' : ` (its claim; its limit is ${memoryAmount(limitBytes)})`}`,
    amount: memoryAmount,
    kind: 'memory',
    strict: true,
    budget: own,
    ...(limitBytes === undefined ? {} : { limit: limitBytes }),
  }
}
