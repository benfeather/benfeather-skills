// Telling a live process from a dead one whose pid was reused: every pool, job and lock record
// holds a pid and its start time. A run started from a sandbox, or escalated out of one, sees other
// processes than its caller: a pid recorded in one pid namespace names nothing, or another process,
// in the other, so job records also keep the namespace they were written in.

import { readFileSync, readlinkSync } from 'node:fs'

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

let namespace: string | undefined

/** This process's pid namespace (`pid:[4026531836]` on Linux); empty where it can't be read. */
export function pidNamespace(): string {
  if (namespace === undefined)
    try {
      namespace = readlinkSync('/proc/self/ns/pid')
    } catch {
      namespace = ''
    }
  return namespace
}
