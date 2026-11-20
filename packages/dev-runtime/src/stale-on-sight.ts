// Reading a heartbeat's age at a single look, for a reader that looks once (job status, job list)
// and can't watch it go untouched as a waiter does (staleHeartbeat).

import { readFileSync, statSync } from 'node:fs'

import { beatStamp, type BeatStamp } from './beat-stamp.ts'
import { heartbeatTiming } from './heartbeat.ts'
import { sleptMs } from './slept-ms.ts'

/** The clocks a one-look reader ages a heartbeat by. */
type Clocks = Readonly<{
  /** The time the machine has slept since boot (sleptMs). */
  slept: () => number | null
  /** This moment as a beat's stamp (beatStamp). */
  now: () => BeatStamp | null
}>

/** The heartbeat at `path`: its mtime and its text, or undefined when it is missing or unreadable. */
function readBeat(path: string): { mtimeMs: number; text: string } | undefined {
  try {
    const mtimeMs = statSync(path, { throwIfNoEntry: false })?.mtimeMs
    return mtimeMs === undefined ? undefined : { mtimeMs, text: readFileSync(path, 'utf8') }
  } catch {
    return undefined
  }
}

/** The stamp a heartbeat's text records, or undefined for a bare touch or a torn write. */
function parseStamp(text: string): BeatStamp | undefined {
  try {
    const value: unknown = JSON.parse(text)
    if (typeof value !== 'object' || value === null) return undefined
    const { boot, monotonicMs } = value as Partial<Record<keyof BeatStamp, unknown>>
    return typeof boot === 'string' &&
      typeof monotonicMs === 'number' &&
      Number.isFinite(monotonicMs)
      ? { boot, monotonicMs }
      : undefined
  } catch {
    return undefined
  }
}

/**
 * Whether the heartbeat at `path` reads stale at one look. A beat stamped with its boot and
 * monotonic time (beatStamp) is stale from another boot, or once staleMs old on CLOCK_MONOTONIC,
 * which stops while the machine sleeps as the beat does. An unstamped one is stale once its
 * wall-clock age, less all the time the machine has slept since boot, is over staleMs, so no
 * suspend makes a live holder look dead. A missing file, or a sleep that can't be read, proves
 * nothing, so it is never stale.
 */
export function staleOnSight(
  path: string,
  { slept = sleptMs, now = beatStamp }: Partial<Clocks> = {},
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
