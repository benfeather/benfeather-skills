// The records in one of a pool's folders as they stand, read-only: those of processes that are gone
// marked stale, not removed (reaping a folder is reap.ts, reading one record read-record.ts).

import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { holderGone } from './holder-gone.ts'
import type { PoolRecord } from './pool-record.ts'
import { readRecord } from './read-record.ts'

/**
 * The records in one of the pool's folders, each marked stale when its process is gone; one without
 * the size it judged the pool by judged it by `unsized`, when given (Pool.unsized).
 * @param directory - The pool's folder.
 * @param unsized - What an unsized record judges the pool by, if anything.
 * @returns The records.
 */
export function readRecords(directory: string, unsized?: number): PoolRecord[] {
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
