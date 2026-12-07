// Libc's clock_gettime, reached through Bun's FFI: Bun reads no clock from boot itself.

import { dlopen, ptr } from 'bun:ffi'

/** A libc clock by its id, read in milliseconds; null where libc can't read it. */
export type Clock = (clock: number) => number | null

/**
 * The clock_gettime of the libc at `library`, or null where it can't be loaded.
 * @param library - The libc's path.
 * @returns The clock, or null.
 */
export function libcClock(library: string): Clock | null {
  try {
    const { symbols } = dlopen(library, {
      clock_gettime: { args: ['i32', 'ptr'], returns: 'i32' },
    })
    const at = new BigInt64Array(2)
    return (id) =>
      symbols.clock_gettime(id, ptr(at)) === 0 ? Number(at[0]) * 1000 + Number(at[1]) / 1e6 : null
  } catch {
    return null
  }
}
