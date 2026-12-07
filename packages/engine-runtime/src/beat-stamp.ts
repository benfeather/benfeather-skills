// When a heartbeat beat, in time that a reader on another process can age exactly: the boot it
// beat in and CLOCK_MONOTONIC then, which stops while the machine sleeps, as the beat does.

import { readFileSync } from 'node:fs'

import { clockMs } from './libc-clock.ts'

/** A beat's moment: the kernel's boot id, and CLOCK_MONOTONIC in milliseconds. */
export type BeatStamp = Readonly<{ boot: string; monotonicMs: number }>

let boot: string | null | undefined

/**
 * The kernel's boot id in the file at `path`, or null where it is missing or empty.
 * @param path - The boot id's file.
 * @returns The boot id, or null.
 */
export function bootIdAt(path: string): string | null {
  try {
    return readFileSync(path, 'utf8').trim() || null
  } catch {
    return null
  }
}

/**
 * This moment as a beat's stamp, or null where the boot id or the monotonic clock is unknown.
 * @returns The stamp, or null.
 */
export function beatStamp(): BeatStamp | null {
  // The boot id is the same for the life of the process.
  if (boot === undefined) boot = bootIdAt('/proc/sys/kernel/random/boot_id')
  const monotonicMs = clockMs('monotonic')
  return boot === null || monotonicMs === null ? null : { boot, monotonicMs }
}

/**
 * A beat's text: its stamp, which one-look readers age it by (staleOnSight), or nothing where the
 * clocks are unknown, leaving them its mtime.
 * @returns The stamp as JSON, or an empty string.
 */
export function stampText(): string {
  const stamp = beatStamp()
  return stamp === null ? '' : JSON.stringify(stamp)
}

/**
 * The stamp a heartbeat's text records, or undefined for a bare touch or a torn write.
 * @param text - The heartbeat file's text.
 * @returns The stamp, or undefined.
 */
export function parseStamp(text: string): BeatStamp | undefined {
  try {
    const value: unknown = JSON.parse(text)
    if (typeof value !== 'object' || value === null) return undefined
    const { boot: bootId, monotonicMs } = value as Partial<Record<keyof BeatStamp, unknown>>
    return typeof bootId === 'string' &&
      typeof monotonicMs === 'number' &&
      Number.isFinite(monotonicMs)
      ? { boot: bootId, monotonicMs }
      : undefined
  } catch {
    return undefined
  }
}
