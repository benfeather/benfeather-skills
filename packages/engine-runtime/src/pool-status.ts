// A pool as it stands, read-only: what is held and free, its holders and its waiters in queue order.

import { join } from 'node:path'

import type { PoolRecord } from './pool-record.ts'
import { queuedBefore } from './queued-before.ts'
import { readRecords } from './read-records.ts'
import type { Pool } from './slot-pool.ts'
import { totalHeld } from './total-held.ts'

/** A pool as it stands: its size and setting, what is held and free, its holders and waiters. */
export interface PoolStatus {
  directory: string
  size: number
  source: string
  held: number
  free: number
  holders: PoolRecord[]
  waiting: PoolRecord[]
}

/**
 * The pool as it stands; read-only, so a dead holder is shown stale, not removed.
 * @param pool - The pool.
 * @returns Its holders, waiters, and what is held and free.
 */
export function poolStatus(pool: Pool): PoolStatus {
  const { directory, size, source } = pool
  const holders = readRecords(join(directory, 'holders'), pool.unsized)
  const held = totalHeld(
    holders.filter((h) => h.stale !== true),
    size,
  )
  return {
    directory,
    size,
    source,
    held,
    free: Math.max(0, size - held),
    holders,
    waiting: readRecords(join(directory, 'waiting'), pool.unsized).toSorted(
      (a, b) => Number(queuedBefore(b, a)) - Number(queuedBefore(a, b)),
    ),
  }
}
