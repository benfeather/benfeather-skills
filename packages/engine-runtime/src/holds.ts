// What one record holds of a pool; what several hold together is total-held.ts.

import type { SlotHolder } from './slot-holder.ts'

/**
 * What a record holds of a pool of `size`: its slots; or the whole pool when they are not a number
 * of at least 0, so a live holder whose record is malformed blocks admission until its process
 * ends; or when they are all of the size it judged the pool by (`of`), so a run that took the whole
 * of a smaller pool (a timed run's GPU lease on an older build) still has it to itself.
 * @param record - The holder's record.
 * @param size - The pool's size.
 * @returns What it holds.
 */
export function holds(record: SlotHolder, size: number): number {
  if (!Number.isFinite(record.slots) || record.slots < 0) return size
  if (record.of !== undefined && record.slots > 0 && record.slots >= record.of)
    return Math.max(size, record.slots)
  return record.slots
}
