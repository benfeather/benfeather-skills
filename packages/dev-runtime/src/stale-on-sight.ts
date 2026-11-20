// Reading a heartbeat's age at a single look, for a reader that looks once (job status, job list)
// and can't watch it go untouched as a waiter does (staleHeartbeat).

import { statSync } from 'node:fs'

import { heartbeatTiming } from './heartbeat.ts'
import { sleptMs } from './slept-ms.ts'

/**
 * Whether the heartbeat at `path` reads stale at one look: its wall-clock age, less all the time
 * the machine has slept since boot (`slept`), is over heartbeatTiming.staleMs. A holder's beat
 * stops while the machine sleeps, so this way no suspend makes a live holder look dead. A missing
 * file, or a sleep that can't be read, proves nothing, so it is never stale.
 */
export function staleOnSight(path: string, slept: () => number | undefined = sleptMs): boolean {
  let mtimeMs: number | undefined
  try {
    mtimeMs = statSync(path, { throwIfNoEntry: false })?.mtimeMs
  } catch {
    return false
  }
  const asleep = mtimeMs === undefined ? undefined : slept()
  if (mtimeMs === undefined || asleep === undefined) return false
  return Date.now() - mtimeMs - asleep > heartbeatTiming.staleMs
}
