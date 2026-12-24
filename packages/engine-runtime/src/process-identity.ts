// Telling a live process from a dead one whose pid was reused: every pool, job and lock record
// holds a pid and its start time.

import { readFileSync } from 'node:fs'

import { errorCode } from './error-code.ts'
import { macZombie } from './mac-processes.ts'

/** The fields of /proc/<pid>/stat a record's holder is judged by. */
export interface ProcessStat {
  /** The state letter: `Z` for a zombie, `X` for one its parent is reaping. */
  readonly state: string
  /** The start time in clock ticks since boot (field 22). */
  readonly startTime: string
}

/** Field 22, the start time, counted from field 3, the state. */
const START_TIME_AFTER_STATE = 19

/**
 * The state and start time in a /proc/<pid>/stat line, or undefined if it has none. The command
 * name, in parentheses, may itself hold `) `, so the last one ends it (proc(5)).
 * @param stat - The stat line.
 * @returns The state and start time, or undefined.
 */
export function parseStat(stat: string): ProcessStat | undefined {
  const end = stat.lastIndexOf(') ')
  if (end === -1) return undefined
  const fields = stat.slice(end + 2).split(' ')
  const [state] = fields
  const startTime = fields[START_TIME_AFTER_STATE]
  return state === undefined || startTime === undefined ? undefined : { state, startTime }
}

/**
 * A Linux process's parsed stat in `proc`; undefined once it has exited, or off Linux.
 * @param pid - The process.
 * @param proc - Where /proc is.
 * @returns Its stat, or undefined.
 */
function readStat(pid: number, proc: string): ProcessStat | undefined {
  try {
    return parseStat(readFileSync(`${proc}/${pid}/stat`, 'utf8'))
  } catch {
    return undefined
  }
}

/**
 * A process's start time in clock ticks (Linux), which tells it from a later one with its pid.
 * `proc` is where /proc is.
 * @param pid - The process.
 * @param proc - Where /proc is.
 * @returns Its start time, or its pid where none is read.
 */
export function processIdentity(pid: number, proc = '/proc'): string {
  return readStat(pid, proc)?.startTime ?? String(pid)
}

/**
 * Whether `pid` runs and, given its identity, is still the process that recorded it, and not
 * a zombie, as `proc` (/proc) shows on Linux and libSystem on macOS. One neither shows is judged by
 * its pid alone: /proc may be unmounted, or hide it.
 * @param pid - The process.
 * @param identity - The identity it recorded, if any.
 * @param proc - Where /proc is.
 * @returns Whether it runs and is still that process.
 */
export function alive(pid: number, identity?: string, proc = '/proc'): boolean {
  const stat = readStat(pid, proc)
  if (stat?.state === 'Z' || stat?.state === 'X') return false
  if (process.platform === 'darwin' && macZombie(pid)) return false
  // Last, since a signal reaches a zombie too: one reaped before its state was read has no pid now.
  try {
    process.kill(pid, 0)
  } catch (error) {
    return errorCode(error) === 'EPERM'
  }
  return identity === undefined || identity === '' || identity === (stat?.startTime ?? String(pid))
}
