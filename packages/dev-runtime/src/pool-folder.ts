// A pool's folder as its queue uses it, under the pool's lock: the live records of its holders and
// waiters, each written and removed by its token, and the main checkout it belongs to.

import { rmSync } from 'node:fs'
import { join } from 'node:path'

import { holdRecord } from './hold-record.ts'
import type { SlotHolder } from './pool-record.ts'
import { recordRoot } from './pool-root.ts'
import { reap } from './reap.ts'
import type { Pool } from './slot-pool.ts'

/** A folder of a pool's records: those that hold its slots, and those that wait for them. */
export type RecordSide = 'holders' | 'waiting'

/** The record operations of one pool's folder. */
export type PoolFolder = Readonly<{
  /** The live records on `side`, those of processes that are gone removed. */
  live: (side: RecordSide) => SlotHolder[]
  /** The file of the record `token` on `side`. */
  path: (side: RecordSide, token: string) => string
  /** Writes `record` on `side`, where the pool's readers find it. */
  write: (side: RecordSide, record: SlotHolder) => void
  /** Removes the record `token` from `side`, if it is there. */
  remove: (side: RecordSide, token: string) => void
  /** Records the main checkout the pool belongs to, for a repository pool (Pool.root). */
  recordRoot: () => void
}>

/**
 * The record operations of `pool`'s folder; a record without the size it judged the pool by reads
 * as judging it by Pool.unsized.
 */
export function poolFolder(pool: Pick<Pool, 'directory' | 'unsized' | 'root'>): PoolFolder {
  const path = (side: RecordSide, token: string) => join(pool.directory, side, `${token}.json`)
  return {
    live: (side) => reap(join(pool.directory, side), pool.unsized),
    path,
    write: (side, record) => {
      holdRecord(path(side, record.token), record)
    },
    remove: (side, token) => {
      rmSync(path(side, token), { force: true })
    },
    recordRoot: () => {
      if (pool.root !== undefined) recordRoot(pool.directory, pool.root)
    },
  }
}
