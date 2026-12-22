// A pool's folder as its queue uses it, under the pool's lock: the live records of its holders and
// waiters, each written and removed by its token.

import { rmSync } from 'node:fs'
import { join } from 'node:path'

import { holdRecord } from './hold-record.ts'
import { leaving, nextLook, type LookOptions, type NextLook } from './next-look.ts'
import { reap } from './reap.ts'
import type { SlotHolder } from './slot-holder.ts'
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
  /** The looks of a launch in the queue, which a record that leaves either side brings forward. */
  looks: (options: Omit<LookOptions, 'watched'>) => NextLook
}>

/**
 * The record operations of `pool`'s folder; a record without the size it judged the pool by reads
 * as judging it by Pool.unsized.
 * @param pool - The pool's folder, and what an unsized record judges it by.
 * @returns The operations.
 */
export function poolFolder(pool: Pick<Pool, 'directory' | 'unsized'>): PoolFolder {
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
    looks: (options) =>
      nextLook({
        ...options,
        watched: (['holders', 'waiting'] as const).map((side) =>
          leaving(join(pool.directory, side)),
        ),
      }),
  }
}
