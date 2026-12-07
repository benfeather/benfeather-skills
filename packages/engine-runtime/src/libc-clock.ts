// The machine's clocks as libc reads them. Bun reads none from boot (process.hrtime and
// performance.now count from the process's start), so libc is asked directly.

import { dlopen, ptr } from 'bun:ffi'

const clockIds = { monotonic: 1, boottime: 7 } as const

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
    // A libc that isn't glibc (musl) names itself otherwise; the clocks are then unknown.
    return null
  }
}

/**
 * The milliseconds since boot on `which` clock: CLOCK_MONOTONIC, which stops while the machine
 * sleeps, or CLOCK_BOOTTIME, which runs on. Null off Linux or where libc's clocks can't be read.
 */
export function clockMs(which: keyof typeof clockIds): number | null {
  // Loaded once: a libc that can't give the clocks (null) isn't asked again.
  if (clock === undefined) clock = libcClock()
  if (clock === null) return null
  try {
    return clock(clockIds[which])
  } catch {
    return null
  }
}
