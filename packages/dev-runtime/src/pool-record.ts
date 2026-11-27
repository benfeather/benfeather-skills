// The records of a pool's holders and waiters as they stand: what each holds, the folder's records
// read back and marked stale when their process is gone, and their order in the queue. Reading one
// record is read-record.ts, reaping a folder reap.ts; the pools themselves are slot-pool.ts.

import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { holderGone } from './holder-gone.ts'
import { readRecord } from './read-record.ts'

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
}

/**
 * A holder or waiter as the pool's status shows it: stale when its process is gone (holderGone, by
 * the record's own heartbeat).
 */
export type PoolRecord = SlotHolder & { readonly stale?: true }

/**
 * The records in one of the pool's folders, each marked stale when its process is gone; one without
 * the size it judged the pool by judged it by `unsized`, when given (Pool.unsized).
 */
export function records(directory: string, unsized?: number): PoolRecord[] {
  if (!existsSync(directory)) return []
  return readdirSync(directory)
    .filter((name) => name.endsWith('.json'))
    .flatMap((name) => {
      const path = join(directory, name)
      const record = readRecord(path, unsized)
      if (record === undefined) return []
      return [holderGone(path, record) ? { ...record, stale: true as const } : record]
    })
}

/**
 * What a record holds of a pool of `size`: its slots; or the whole pool when they are not a number
 * of at least 0, so a live holder whose record is malformed blocks admission until its process
 * ends; or when they are all of the size it judged the pool by (`of`), so a run that took the whole
 * of a smaller pool (a timed run's GPU lease on an older build) still has it to itself.
 */
export function holds(record: SlotHolder, size: number): number {
  if (!Number.isFinite(record.slots) || record.slots < 0) return size
  if (record.of !== undefined && record.slots > 0 && record.slots >= record.of)
    return Math.max(size, record.slots)
  return record.slots
}
/** How many slots the records hold together, of a pool of `size`. */
export const sum = (list: readonly SlotHolder[], size: number): number =>
  list.reduce((total, r) => total + holds(r, size), 0)
/** Whether `a` came before `b` in the queue: the earlier, then the lower token. */
export const before = (a: SlotHolder, b: SlotHolder): boolean =>
  a.since < b.since || (a.since === b.since && a.token < b.token)
