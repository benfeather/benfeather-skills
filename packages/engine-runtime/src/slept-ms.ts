// How long this machine has slept since it booted. CLOCK_BOOTTIME runs on through a suspend and
// CLOCK_MONOTONIC stops, so their gap is the length of every suspend.

import { clockMs } from './libc-clock.ts'

/**
 * The milliseconds this machine has spent suspended since boot, or null off Linux or where libc's
 * clocks can't be read.
 * @returns The milliseconds, or null.
 */
export function sleptMs(): number | null {
  const monotonic = clockMs('monotonic')
  const boottime = clockMs('boottime')
  if (monotonic === null || boottime === null) return null
  return Math.max(0, boottime - monotonic)
}
