// Reading a heartbeat's age at a single look, for a reader that looks once (job status, job list)
// and can't watch it go untouched as a waiter does (staleHeartbeat).

import { readFileSync, statSync } from 'node:fs'

import { beatStamp, parseStamp, type BeatStamp } from './beat-stamp.ts'
import { heartbeatTiming } from './heartbeat.ts'
import { sleptMs } from './slept-ms.ts'

/**
 * The heartbeat at `path`: its mtime and its text, or undefined when it is missing or unreadable.
 * @param path - The heartbeat.
 * @returns Its modification time and text, or undefined.
 */
function readBeat(path: string): { mtimeMs: number; text: string } | undefined {
  try {
    const mtimeMs = statSync(path, { throwIfNoEntry: false })?.mtimeMs
    return mtimeMs === undefined ? undefined : { mtimeMs, text: readFileSync(path, 'utf8') }
  } catch {
    return undefined
  }
}

/**
 * Whether the heartbeat at `path` reads stale at one look: a stamped beat from another boot or
 * staleMs old on CLOCK_MONOTONIC, or an unstamped one whose wall-clock age, less all the time the
 * machine has slept since boot, is over staleMs. A missing file or unreadable clocks prove
 * nothing.
 * @param path - The heartbeat.
 * @param clocks - The machine's clocks.
 * @param clocks.slept - The time the machine has slept since boot (default sleptMs).
 * @param clocks.now - This moment as a beat's stamp (default beatStamp).
 * @returns Whether it reads stale.
 */
export function staleOnSight(
  path: string,
  {
    slept = sleptMs,
    now = beatStamp,
  }: Readonly<{ slept?: () => number | null; now?: () => BeatStamp | null }> = {},
): boolean {
  const beat = readBeat(path)
  if (beat === undefined) return false
  const stamp = parseStamp(beat.text)
  const current = stamp && now()
  if (stamp && current) {
    return (
      stamp.boot !== current.boot ||
      current.monotonicMs - stamp.monotonicMs > heartbeatTiming.staleMs
    )
  }
  const asleep = slept()
  if (asleep === null) return false
  return Date.now() - beat.mtimeMs - asleep > heartbeatTiming.staleMs
}
