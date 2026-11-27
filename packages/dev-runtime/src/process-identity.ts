// Telling a live process from a dead one whose pid was reused: every pool, job and lock record
// holds a pid and its start time.

import { readFileSync } from 'node:fs'

/** The fields of /proc/<pid>/stat a record's holder is judged by. */
export interface ProcessStat {
  /** The state letter: `Z` for a zombie. */
  readonly state: string
  /** The start time in clock ticks since boot (field 22). */
  readonly startTime: string
}

/** Field 22, the start time, counted from field 3, the state. */
const START_TIME_AFTER_STATE = 19

/**
 * The state and start time in a /proc/<pid>/stat line, or undefined if it has none. The command
 * name, in parentheses, may itself hold `) `, so the last one ends it (proc(5)).
 */
export function parseStat(stat: string): ProcessStat | undefined {
  const end = stat.lastIndexOf(') ')
  if (end === -1) return undefined
  const fields = stat.slice(end + 2).split(' ')
  const [state] = fields
  const startTime = fields[START_TIME_AFTER_STATE]
  return state === undefined || startTime === undefined ? undefined : { state, startTime }
}

/** A Linux process's parsed stat; undefined once it has exited, or off Linux. */
function readStat(pid: number): ProcessStat | undefined {
  try {
    return parseStat(readFileSync(`/proc/${pid}/stat`, 'utf8'))
  } catch {
    return undefined
  }
}

/** A process's start time in clock ticks (Linux), which tells it from a later one with its pid. */
export function processIdentity(pid: number): string {
  return readStat(pid)?.startTime ?? String(pid)
}

/** Whether `pid` runs and, given its identity, is still the process that recorded it. */
export function alive(pid: number, identity?: string): boolean {
  try {
    process.kill(pid, 0)
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
  if (process.platform === 'linux' && readStat(pid)?.state === 'Z') return false
  return identity === undefined || identity === '' || identity === processIdentity(pid)
}
