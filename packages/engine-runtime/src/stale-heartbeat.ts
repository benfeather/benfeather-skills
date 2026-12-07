// Reading a heartbeat's age as this process watched it. A beat runs on the holder's timers, which
// stop while the machine sleeps, so a wall-clock age would read a live holder dead after a suspend
// or a clock jump; the time this process saw the file go untouched can't.

import { statSync } from 'node:fs'

import { heartbeatWatches as watched } from './heartbeat-watches.ts'
import { heartbeatTiming } from './heartbeat.ts'

/**
 * The mtime of `path`, or undefined when it is missing or unreadable.
 * @param path - The file.
 * @returns Its modification time, or undefined.
 */
function mtimeOf(path: string): number | undefined {
  try {
    return statSync(path, { throwIfNoEntry: false })?.mtimeMs
  } catch {
    return undefined
  }
}

/**
 * Whether this process has watched the heartbeat file at `path` go untouched for longer than
 * heartbeatTiming.staleMs, `now` and the watch both on performance.now. Its first sight, or a beat
 * since, starts the watch. A missing or unreadable one (a record written before heartbeats were)
 * proves nothing, so it is never stale.
 * @param path - The heartbeat.
 * @param now - The time, on performance.now's clock.
 * @returns Whether it is stale.
 */
export function staleHeartbeat(path: string, now = performance.now()): boolean {
  const mtimeMs = mtimeOf(path)
  if (mtimeMs === undefined) {
    watched.delete(path)
    return false
  }
  const seen = watched.get(path)
  if (seen?.mtimeMs !== mtimeMs) {
    watched.set(path, { mtimeMs, since: now })
    return false
  }
  return now - seen.since > heartbeatTiming.staleMs
}
