// Reading a heartbeat's age as this process watched it. A beat runs on the holder's timers, which
// stop while the machine sleeps, so a wall-clock age would read a live holder dead after a suspend
// or a clock jump; the time this process saw the file go untouched can't.

import { statSync } from 'node:fs'

import { heartbeatTiming } from './heartbeat.ts'

/**
 * Each heartbeat file being watched: its mtime when last seen to change, and when
 * (performance.now).
 */
const watched = new Map<string, Readonly<{ mtimeMs: number; since: number }>>()

/** The mtime of `path`, or undefined when it is missing or unreadable. */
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
