// How long this machine has slept since it booted. CLOCK_BOOTTIME runs on through a suspend and
// CLOCK_MONOTONIC stops, so their gap is the length of every suspend. Bun reads neither from boot
// (process.hrtime and performance.now count from the process's start), so libc is asked directly.

import { dlopen, ptr } from 'bun:ffi'

const CLOCK_MONOTONIC = 1
const CLOCK_BOOTTIME = 7

type Clock = (clock: number) => number

let clock: Clock | null | undefined

/** Libc's clock_gettime as milliseconds, or null where it can't be reached. */
function libcClock(): Clock | null {
  if (process.platform !== 'linux') return null
  try {
    const { symbols } = dlopen('libc.so.6', {
      clock_gettime: { args: ['i32', 'ptr'], returns: 'i32' },
    })
    const at = new BigInt64Array(2)
    return (id) => {
      if (symbols.clock_gettime(id, ptr(at)) !== 0) throw new Error(`clock ${String(id)} unread`)
      return Number(at[0]) * 1000 + Number(at[1]) / 1e6
    }
  } catch {
    // A libc that isn't glibc (musl) names itself otherwise; the sleep is then unknown.
    return null
  }
}

/**
 * The milliseconds this machine has spent suspended since boot, or null off Linux or where libc's
 * clocks can't be read.
 */
export function sleptMs(): number | null {
  // Loaded once: a libc that can't give the clocks (null) isn't asked again.
  if (clock === undefined) clock = libcClock()
  if (clock === null) return null
  try {
    const monotonic = clock(CLOCK_MONOTONIC)
    return Math.max(0, clock(CLOCK_BOOTTIME) - monotonic)
  } catch {
    return null
  }
}
