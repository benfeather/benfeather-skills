// When a heartbeat beat, in time that a reader on another process can age exactly: the boot it
// beat in and CLOCK_MONOTONIC then, which stops while the machine sleeps, as the beat does.

import { readFileSync } from 'node:fs'

import { clockMs } from './libc-clock.ts'

/** A beat's moment: the kernel's boot id, and CLOCK_MONOTONIC in milliseconds. */
export type BeatStamp = Readonly<{ boot: string; monotonicMs: number }>

let boot: string | null | undefined

function bootId(): string | null {
  try {
    return readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim() || null
  } catch {
    return null
  }
}

/** This moment as a beat's stamp, or null where the boot id or the monotonic clock is unknown. */
export function beatStamp(): BeatStamp | null {
  // The boot id is the same for the life of the process.
  if (boot === undefined) boot = bootId()
  const monotonicMs = clockMs('monotonic')
  return boot === null || monotonicMs === null ? null : { boot, monotonicMs }
}
