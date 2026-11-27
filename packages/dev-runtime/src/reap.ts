// Reaping a pool's folder of records: the live ones kept, those of processes that are gone removed.

import { mkdirSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { forgetVanishedWatches } from './forget-vanished-watches.ts'
import { holderGone } from './holder-gone.ts'
import type { SlotHolder } from './pool-record.ts'
import { readRecord } from './read-record.ts'
import { reapRecord } from './reap-record.ts'

/** Whether the file at `path` has stood past the 5 s a record may take to be written whole. */
function isOld(path: string): boolean {
  try {
    return Date.now() - statSync(path).mtimeMs > 5000
  } catch {
    return false
  }
}

/**
 * The live records of a folder, removing those of dead processes and unreadable leftovers, and
 * forgetting the watches of records gone from it.
 *
 * @param directory - The folder of records (a pool's `holders` or `waiting`).
 * @param unsized - The size a record that names none judged its pool by (Pool.unsized), if any.
 */
export function reap(directory: string, unsized?: number): SlotHolder[] {
  mkdirSync(directory, { recursive: true })
  const live: SlotHolder[] = []
  const names = readdirSync(directory)
  forgetVanishedWatches(directory, names)
  for (const name of names) {
    const path = join(directory, name)
    const record = readRecord(path, unsized)
    if (record !== undefined && !holderGone(path, record)) live.push(record)
    else if (record !== undefined || isOld(path)) reapRecord(path)
  }
  return live
}
