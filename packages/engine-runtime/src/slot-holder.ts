// A launch's holder record: its shape, the one it makes to queue and hold slots with, and the one
// its parent launch holds and passes down to it.

import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

import { holderGone } from './holder-gone.ts'
import type { Job } from './jobs.ts'
import { settleBudget, type OwnBudget } from './pool-budget.ts'
import { processRecord } from './process-record.ts'
import { readRecord } from './read-record.ts'
import type { Measure } from './slot-pool.ts'
import type { Workspace } from './workspace.ts'

/** One grant of slots: who took them, and how many. */
export interface SlotHolder {
  readonly token: string
  readonly pid: number
  readonly identity: string
  /** The pid namespace `pid` was recorded in; absent in records written before it. */
  readonly namespace?: string
  /** Slots taken from the pool. */
  readonly slots: number
  /** These and the slots of the holder that started this one, which its processes may use. */
  readonly covers: number
  readonly operation: string
  readonly checkout: string
  readonly job: string | null
  /** When it was granted, or for a waiter when it began to wait: the queue's order. */
  readonly since: string
  /** The token of the enclosing admission's grant it was launched inside, if any. */
  readonly parent?: string
  /**
   * The size it judges the pool by, and where that came from, for a pool every launch must judge by
   * one size (Pool.oneSize).
   */
  readonly budget?: Readonly<{ size: number; source: string; off?: true }>
  /** The cap of the run it admits, for a pool whose launches claim less than that (memory). */
  readonly limit?: number
  /**
   * The size it judged the pool by, for a pool each launch sizes for itself (the GPU lease, Pool.
   * unsized): a record that took all of it holds the whole pool, whatever size another judges by.
   */
  readonly of?: number
  /** Held by a process open until somebody closes it, which nothing queues behind (the GPU). */
  readonly lasting?: true
}

/**
 * The live holder record `token` names in the pool at `directory`, if any.
 * @param directory - The pool's folder.
 * @param token - The grant's token, if any.
 * @returns The holder, or undefined.
 */
export function liveGrant(directory: string, token: string | undefined): SlotHolder | undefined {
  if (token === undefined || !/^[\w-]+$/u.test(token)) return undefined
  const path = join(directory, 'holders', `${token}.json`)
  const holder = readRecord(path)
  return holder !== undefined && !holderGone(path, holder) ? holder : undefined
}

/**
 * A launch's grant record, before it is granted.
 * @param ws - The checkout.
 * @param operation - The launch's operation.
 * @param slots - What the launch wants, its job and how it is held.
 * @returns The record.
 */
export function holderRecord(
  ws: Workspace,
  operation: string,
  slots: Readonly<{
    extra: number
    need: number
    job: Job | undefined
    parent: SlotHolder | undefined
  }>,
): SlotHolder {
  const { job, parent } = slots
  return {
    token: randomUUID(),
    ...processRecord(process.pid),
    slots: slots.extra,
    covers: slots.need,
    operation,
    checkout: ws.root,
    job: job?.record.id ?? null,
    since: new Date().toISOString(),
    ...(parent ? { parent: parent.token } : {}),
  }
}

/**
 * `record` given to process `pid`: it names that process, so it is held until that one exits.
 * @param record - The record.
 * @param pid - The process.
 * @returns The record, held by that process.
 */
export const ownedBy = (record: SlotHolder, pid: number): SlotHolder => ({
  ...record,
  ...processRecord(pid),
})

/**
 * The note of a launch that wants more than the whole pool.
 * @param operation - The launch's operation.
 * @param count - What it wants.
 * @param measure - The pool's measure.
 * @param measure.size - The pool's size.
 * @param measure.amount - Names an amount.
 * @returns The note.
 */
export const capNote = (operation: string, count: number, { size, amount }: Measure): string =>
  `${operation} wants ${amount(count)}, more than the pool's ${amount(size)}: it took all of it, so it runs alone.`

/**
 * A launch's claim as the pool's lock finds it: the budget it judges the pool by (settleBudget),
 * and its record capped at that size with a note, so a run that wants more than the whole pool
 * takes all of it and runs alone (with no holder beside it, even at a size of 0); a claim of
 * nothing with admission off.
 * @param pool - The pool and the launch's want.
 * @param me - The launch's record.
 * @param waiting - Whether it waits.
 * @param others - The pool's other live records.
 * @returns The size, its source, the record and any cap's note.
 */
export function claimUnderLock(
  pool: Readonly<
    Measure & {
      ws: Workspace
      source: string
      budget: OwnBudget | undefined
      /** Set for a pool each launch sizes for itself: its record names the size it judged by. */
      unsized: number | undefined
      /** What the launch wants before any cap, and what its parent's grant covers of it. */
      count: number
      covered: number
    }
  >,
  me: SlotHolder,
  waiting: boolean,
  others: readonly SlotHolder[],
): { size: number; source: string; me: SlotHolder; capped: string | undefined } {
  const own = pool.budget
  const budget = own === undefined ? undefined : settleBudget({ ...pool, own, waiting }, me, others)
  const size = budget?.size ?? pool.size
  const off = budget?.off === true
  const need = off ? 0 : Math.min(pool.count, size)
  return {
    size,
    source: budget?.source ?? pool.source,
    me: {
      ...me,
      slots: Math.max(0, need - pool.covered),
      covers: need,
      ...(budget === undefined ? {} : { budget }),
      ...(pool.unsized === undefined ? {} : { of: size }),
    },
    capped:
      pool.count > size && !off ? capNote(me.operation, pool.count, { ...pool, size }) : undefined,
  }
}
