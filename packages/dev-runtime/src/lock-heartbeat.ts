// The heartbeat of the locks this process holds: each owner.json is touched as it is held, so a
// process in another pid namespace, which can't see the holder's pid, can tell it has died.

import { readFileSync, utimesSync } from 'node:fs'
import { join } from 'node:path'

import { heartbeatTiming } from './heartbeat.ts'

const held = new Map<string, string>()
let timer: ReturnType<typeof setInterval> | undefined

/**
 * Touches each held lock's owner.json, and forgets those released or recovered since. Any other
 * failure (EMFILE, EACCES) keeps the lock for the next beat, so one bad beat doesn't let it go
 * stale.
 */
function beat(): void {
  const now = new Date()
  for (const [directory, token] of held) {
    const file = join(directory, 'owner.json')
    try {
      // Only this take's owner.json: a successor's must show its own life.
      if (readFileSync(file, 'utf8').includes(token)) utimesSync(file, now, now)
      else held.delete(directory)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') held.delete(directory)
    }
  }
  if (held.size === 0) {
    clearInterval(timer)
    timer = undefined
  }
}

/** Keeps the lock in `directory`, taken as `token`, beating until it is released or recovered. */
export function beatLock(directory: string, token: string): void {
  held.set(directory, token)
  if (timer === undefined) {
    timer = setInterval(beat, heartbeatTiming.beatMs)
    timer.unref()
  }
}
