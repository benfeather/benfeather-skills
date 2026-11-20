// Reading a heartbeat file's age.

import { statSync } from 'node:fs'

import { heartbeat } from './heartbeat.ts'

/**
 * Whether the heartbeat file at `path` has gone untouched past heartbeat.staleMs. A missing or
 * unreadable one (a record written before heartbeats were) proves nothing, so it is never stale.
 */
export function staleHeartbeat(path: string, now = Date.now()): boolean {
  try {
    const beat = statSync(path, { throwIfNoEntry: false })
    return beat !== undefined && now - beat.mtimeMs > heartbeat.staleMs
  } catch {
    return false
  }
}
