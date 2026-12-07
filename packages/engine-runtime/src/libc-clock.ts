// The machine's clocks as libc reads them. Bun reads none from boot (process.hrtime and
// performance.now count from the process's start), so libc is asked directly.

import { libcClock, type Clock } from './libc.ts'

const clockIds = { monotonic: 1, boottime: 7 } as const

let clock: Clock | null | undefined

/**
 * The milliseconds since boot on `which` clock: CLOCK_MONOTONIC, which stops while the machine
 * sleeps, or CLOCK_BOOTTIME, which runs on. Null off Linux or where libc's clocks can't be read.
 * @param which - The clock.
 * @returns Its milliseconds, or null.
 */
export function clockMs(which: keyof typeof clockIds): number | null {
  // Loaded once: a libc that can't give the clocks (null) isn't asked again. A libc that isn't
  // glibc (musl) names itself otherwise; the clocks are then unknown.
  if (clock === undefined) clock = process.platform === 'linux' ? libcClock('libc.so.6') : null
  return clock === null ? null : clock(clockIds[which])
}
