// The heartbeat of what this process holds: each lock's owner.json, and each slot or queue record,
// is touched as it is held, so a process in another pid namespace, which can't see the holder's pid,
// can tell it has died. One timer beats them all.

import { readFileSync, utimesSync } from 'node:fs'

import { errorCode } from './error-code.ts'
import { heartbeatTiming } from './heartbeat.ts'

/** A file beaten for a take: the token it names, and who to tell if another take replaces it. */
type Beat = Readonly<{ token: string; lost: (() => void) | undefined }>

const held = new Map<string, Beat>()
/** How many beats in a row have failed for each held file. */
const failures = new Map<string, number>()
let timer: ReturnType<typeof setInterval> | undefined

/**
 * Whether the file's beat, failing again, has now failed for about staleMs, as long as a waiter
 * takes to judge it dead: its holder must then count it lost.
 * @param file - The record.
 * @returns Whether its holder must count it lost.
 */
function failedTooLong(file: string): boolean {
  const failed = (failures.get(file) ?? 0) + 1
  failures.set(file, failed)
  return failed * heartbeatTiming.beatMs >= heartbeatTiming.staleMs
}

/**
 * Touches each held file, and forgets those removed or replaced since, telling their holder: one
 * stops its beat as it gives the file up, so a beat that finds it gone or another's lost it. Any
 * other failure (EMFILE, EACCES) keeps the file for the next beat, so one bad beat doesn't let it
 * go stale; beats that fail for staleMs have let it go stale, so it is lost too.
 */
function beat(): void {
  const now = new Date()
  for (const [file, { token, lost }] of held) {
    try {
      // Only this take's file: a successor's must show its own life.
      if (readFileSync(file, 'utf8').includes(token)) {
        utimesSync(file, now, now)
        failures.delete(file)
        continue
      }
    } catch (error) {
      if (errorCode(error) !== 'ENOENT' && !failedTooLong(file)) continue
    }
    held.delete(file)
    failures.delete(file)
    try {
      lost?.()
    } catch (error) {
      // A notice that throws must not end the process, nor stop the other records' beats.
      // oxlint-disable-next-line eslint/no-console -- stderr is all a lost record's failed notice has left
      console.error(`A lost record's notice failed: ${String(error)}`)
    }
  }
  if (held.size === 0) {
    clearInterval(timer)
    timer = undefined
  }
}

/**
 * Beats `file`, which names `token`, until the returned stop. Should another take replace or remove
 * it first, the beat ends and calls `lost`.
 * @param file - The record.
 * @param token - The take it names.
 * @param lost - What to call should the record be lost.
 * @returns The beat's stop.
 */
export function beatRecord(file: string, token: string, lost?: () => void): () => void {
  const entry: Beat = { token, lost }
  held.set(file, entry)
  failures.delete(file)
  if (timer === undefined) {
    timer = setInterval(beat, heartbeatTiming.beatMs)
    timer.unref()
  }
  return () => {
    if (held.get(file) !== entry) return
    held.delete(file)
    failures.delete(file)
  }
}
