// Telling a live process from a dead one whose pid was reused: every pool, job and lock record
// holds a pid and its start time.

import { readFileSync } from 'node:fs'

/** A process's start time in clock ticks (Linux), which tells it from a later one with its pid. */
export function processIdentity(pid: number): string {
  try {
    return readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]?.split(' ')[19] ?? String(pid)
  } catch {
    return String(pid)
  }
}

/** Whether `pid` runs and, given its identity, is still the process that recorded it. */
export function alive(pid: number, identity?: string): boolean {
  try {
    process.kill(pid, 0)
    if (
      process.platform === 'linux' &&
      readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]?.startsWith('Z ') === true
    )
      return false
    return identity === undefined || identity === '' || identity === processIdentity(pid)
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}
