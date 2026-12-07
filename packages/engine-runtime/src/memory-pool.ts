// The machine's engine memory pool (memory-lease.ts): its slots are bytes, and it is judged by one
// budget, GODOT_DEV_MEMORY_BUDGET_GB or the machine's RAM less a reserve, that every launch shares.

import { totalmem } from 'node:os'
import { join } from 'node:path'

import { gigabytes, gib, memoryReserveBytes as reserveBytes } from './memory.ts'
import type { OwnBudget } from './pool-budget.ts'
import { readRecords } from './read-records.ts'
import { refusalError } from './refusal.ts'
import { here, type Pool, type PoolPlace } from './slot-pool.ts'

/** The variable that sets the memory pool's size in gigabytes; 0 turns memory admission off. */
const memoryBudgetVariable = 'GODOT_DEV_MEMORY_BUDGET_GB'

/**
 * An amount of memory for messages: `24 GB`.
 * @param bytes - The memory.
 * @returns The text.
 */
const memoryAmount = (bytes: number): string => `${gigabytes(bytes)} GB`

/**
 * The memory pool's budget in bytes as this process sets it: GODOT_DEV_MEMORY_BUDGET_GB, a finite
 * number of gigabytes of at least 0 (0 turns admission off), else RAM less 4 GB; 0 usable bytes on
 * a host with no more RAM than the reserve, so every capped run there takes all of it and runs
 * alone.
 * @param env - The environment that may set GODOT_DEV_MEMORY_BUDGET_GB.
 * @returns The budget, its source and whether the setting forces it.
 */
function ownBudget(env: PoolPlace['env']): OwnBudget {
  const given = env[memoryBudgetVariable]
  const value = given === '' ? undefined : given
  if (value !== undefined) {
    const forced = Number(value)
    // A count of bytes past the safe integers (1e300 GB) is no budget: it reads Infinity, and
    // serialises to null in the records every launch judges the pool by.
    if (!(forced >= 0) || !Number.isSafeInteger(Math.round(forced * gib))) throw badBudget(value)
    if (forced === 0)
      return {
        size: 0,
        source: `${memoryBudgetVariable}=0, memory admission off`,
        off: true,
        forced: true,
      }
    return { size: Math.round(forced * gib), source: memoryBudgetVariable, forced: true }
  }
  const ram = totalmem()
  return {
    size: Math.max(0, ram - reserveBytes),
    source:
      ram <= reserveBytes
        ? `${memoryAmount(ram)} of RAM, no more than the ${memoryAmount(reserveBytes)} reserve, so every capped run runs alone (${memoryBudgetVariable} sets a budget)`
        : `${memoryAmount(ram)} of RAM less ${memoryAmount(reserveBytes)}`,
    forced: false,
  }
}

/**
 * The refusal of a budget setting that is no whole number of bytes of at least 0.
 * @param value - The setting.
 * @returns INVALID_ARGUMENT.
 */
function badBudget(value: string) {
  const instead = `Set ${memoryBudgetVariable} to a number of gigabytes of at least 0 that the machine could hold (0 turns memory admission off), or unset it for RAM less ${memoryAmount(reserveBytes)}.`
  return refusalError(
    'INVALID_ARGUMENT',
    `${memoryBudgetVariable} is ${value}, which is no budget of engine memory. ${instead}`,
    { refused: `the engine memory budget ${memoryBudgetVariable}=${value}`, heldBy: [], instead },
    { legacy: { [memoryBudgetVariable]: value } },
  )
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
 * @param place - The pools folder and the environment that sizes the pool.
 * @returns The pool.
 */
export function memoryPool(limitBytes?: number, place: PoolPlace = here()): Pool {
  const directory = join(place.root, 'memory')
  const own = ownBudget(place.env)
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
