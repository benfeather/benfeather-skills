// The heartbeat of what this process holds: each lock's owner.json, and each slot or queue record,
// is touched as it is held, so a process in another pid namespace, which can't see the holder's pid,
// can tell it has died. One timer beats them all.

import { readFileSync, utimesSync } from 'node:fs'

import { heartbeatTiming } from './heartbeat.ts'

/** A file beaten for a take: the token it names, and who to tell if another take replaces it. */
type Beat = Readonly<{ token: string; lost: (() => void) | undefined }>

const held = new Map<string, Beat>()
let timer: ReturnType<typeof setInterval> | undefined

/**
 * Touches each held file, and forgets those removed or replaced since, telling their holder: one
 * stops its beat as it gives the file up, so a beat that finds it gone or another's lost it. Any
 * other failure (EMFILE, EACCES) keeps the file for the next beat, so one bad beat doesn't let it
 * go stale.
 */
function beat(): void {
  const now = new Date()
  for (const [file, { token, lost }] of held) {
    try {
      // Only this take's file: a successor's must show its own life.
      if (readFileSync(file, 'utf8').includes(token)) {
        utimesSync(file, now, now)
        continue
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') continue
    }
    held.delete(file)
    lost?.()
  }
  if (held.size === 0) {
    clearInterval(timer)
    timer = undefined
  }
}

/**
 * Beats `file`, which names `token`, until the returned stop. Should another take replace or remove
 * it first, the beat ends and calls `lost`.
 */
export function beatRecord(file: string, token: string, lost?: () => void): () => void {
  const entry: Beat = { token, lost }
  held.set(file, entry)
  if (timer === undefined) {
    timer = setInterval(beat, heartbeatTiming.beatMs)
    timer.unref()
  }
  return () => {
    if (held.get(file) === entry) held.delete(file)
  }
}
