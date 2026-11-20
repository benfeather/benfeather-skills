// The heartbeat of the locks this process holds: each owner.json is touched as it is held, so a
// process in another pid namespace, which can't see the holder's pid, can tell it has died.

import { readFileSync, utimesSync } from 'node:fs'
import { join } from 'node:path'

import { heartbeat } from './heartbeat.ts'

const held = new Map<string, string>()
let timer: ReturnType<typeof setInterval> | undefined

/** Touches each held lock's owner.json, and forgets those released or recovered since. */
function beat(): void {
  const now = new Date()
  for (const [directory, token] of held) {
    const file = join(directory, 'owner.json')
    try {
      // Only this take's owner.json: a successor's must show its own life.
      if (!readFileSync(file, 'utf8').includes(token)) throw new Error('taken over')
      utimesSync(file, now, now)
    } catch {
      held.delete(directory)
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
    timer = setInterval(beat, heartbeat.beatMs)
    timer.unref()
  }
}
