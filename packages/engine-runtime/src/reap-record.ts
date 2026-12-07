import { rmSync } from 'node:fs'

import { heartbeatWatches } from './heartbeat-watches.ts'

/**
 * Removes the record at `path` of a holder or waiter judged dead, and forgets the watch of its
 * heartbeat, so a long-lived process watches only the records that still exist.
 * @param path - The record.
 */
export function reapRecord(path: string): void {
  rmSync(path, { force: true })
  heartbeatWatches.delete(path)
}
